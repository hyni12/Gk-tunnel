import type { Prisma, SshAccount } from "../../generated/prisma/client";
import {
  endOfDayUtc, gbToMb, mbToBytes, mbToGb,
  type AccountStatus, type AccountView,
} from "../accounts";
import type { AuditAction } from "./audit";
import { db } from "./db";
import { ProviderError, type SshAccountProvider, type UsageEntry } from "./ssh/provider";

export class AccountError extends Error {
  constructor(readonly status: 400 | 404 | 409 | 502, message: string) { super(message); }
}

export type Actor = { ip?: string };

// One process, so a promise chain keeps account changes from interleaving.
const globalLock = globalThis as unknown as { accountQueue?: Promise<unknown> };
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const result = (globalLock.accountQueue ?? Promise.resolve()).then(task, task);
  globalLock.accountQueue = result.catch(() => undefined);
  return result;
}

export function statusOf(account: Pick<SshAccount, "suspended" | "expiresAt">, now = new Date()): AccountStatus {
  if (account.suspended) return "suspended";
  return account.expiresAt <= now ? "expired" : "active";
}

function toView(a: SshAccount, currentConnections: number | null = null, usage?: UsageEntry): AccountView {
  return {
    id: a.id, username: a.username, description: a.description, status: statusOf(a), expired: a.expiresAt <= new Date(),
    expiryDate: a.expiresAt.toISOString().slice(0, 10), bandwidthLimitGb: mbToGb(a.bandwidthLimitMb),
    maxConnections: a.maxConnections, createdAt: a.createdAt.toISOString(),
    passwordChangedAt: a.passwordChangedAt.toISOString(),
    bandwidthUsedBytes: usage?.bytes ?? null, currentConnections, overLimit: usage?.overQuota ?? false,
  };
}

function statusFilter(status: AccountStatus, now = new Date()): Prisma.SshAccountWhereInput {
  if (status === "suspended") return { suspended: true };
  return { suspended: false, expiresAt: status === "active" ? { gt: now } : { lte: now } };
}

const entry = (action: AuditAction, actor: Actor, detail: string) => ({ action, ipAddress: actor.ip, detail });

export function createAccountService(provider: SshAccountProvider) {
  async function find(id: number) {
    const account = await db.sshAccount.findUnique({ where: { id } });
    if (!account) throw new AccountError(404, "Account not found");
    return account;
  }

  /** Runs a provider operation, recording and translating failures. Never logs inputs. */
  async function onServer(actor: Actor, username: string, operation: () => Promise<void>) {
    try {
      await operation();
    } catch (error) {
      await db.auditLog.create({ data: entry("account.operation_failed", actor, username) });
      if (error instanceof ProviderError && error.code !== "failed") throw new AccountError(409, error.message);
      throw new AccountError(502, "The server operation failed. Nothing was changed in the dashboard.");
    }
  }

  /** Server first, then the record and its audit entry together. Undo the server step if saving fails. */
  async function change(actor: Actor, account: SshAccount, action: AuditAction, data: Prisma.SshAccountUpdateInput,
    apply: () => Promise<void>, undo?: () => Promise<void>) {
    await onServer(actor, account.username, apply);
    try {
      const [updated] = await db.$transaction([
        db.sshAccount.update({ where: { id: account.id }, data }),
        db.auditLog.create({ data: entry(action, actor, account.username) }),
      ]);
      return toView(updated);
    } catch (error) {
      await undo?.().catch(() => undefined);
      throw error;
    }
  }

  /** Measured usage per account; null when the server cannot be asked. Never guessed. */
  async function usageMap() {
    try { const list = await provider.getUsage(); return list ? new Map(list.map((u) => [u.username, u])) : null; } catch { return null; }
  }

  return {
    /** Live connections grouped by user, measured on the server. */
    async sessions() {
      const list = await provider.listSessions();
      const known = new Set((await db.sshAccount.findMany({ select: { username: true } })).map((a) => a.username));
      const by = new Map<string, { username: string; connections: number; longestSeconds: number }>();
      for (const x of list) {
        const e = by.get(x.username) ?? { username: x.username, connections: 0, longestSeconds: 0 };
        e.connections++; e.longestSeconds = Math.max(e.longestSeconds, x.seconds); by.set(x.username, e);
      }
      return [...by.values()].map((e) => ({ ...e, inDashboard: known.has(e.username) })).sort((a, b) => a.username.localeCompare(b.username));
    },

    disconnect(actor: Actor, username: string) {
      return exclusive(async () => {
        let closed = 0;
        await onServer(actor, username, async () => { closed = await provider.disconnectUser(username); });
        await db.auditLog.create({ data: entry("session.disconnected", actor, `${username} (${closed})`) });
        return closed;
      });
    },

    /** Compares the dashboard records with the accounts that really exist on the server. Changes nothing. */
    async syncReport() {
      const [records, serverUsers] = await Promise.all([db.sshAccount.findMany({ orderBy: { username: "asc" } }), provider.listUsers()]);
      const real = new Map(serverUsers.map((u) => [u.username, u]));
      const missingOnServer: string[] = [], drift: { username: string; problems: string[] }[] = [];
      for (const a of records) {
        const u = real.get(a.username);
        if (!u) { missingOnServer.push(a.username); continue; }
        const problems: string[] = [];
        const shouldLock = a.suspended;
        if (u.locked !== shouldLock) problems.push(shouldLock ? "Suspended here but not locked on the server" : "Locked on the server but active here");
        const day = a.expiresAt.toISOString().slice(0, 10);
        if (u.expiryDate !== day) problems.push(`Expiry differs (dashboard ${day}, server ${u.expiryDate ?? "none"})`);
        if (u.maxConnections !== a.maxConnections) problems.push(`Connection limit differs (dashboard ${a.maxConnections}, server ${u.maxConnections ?? "none"})`);
        const wantQuota = mbToBytes(a.bandwidthLimitMb);
        if (u.quotaBytes !== wantQuota) problems.push(`Data limit differs (dashboard ${wantQuota === null ? "unlimited" : `${a.bandwidthLimitMb} MB`}, server ${u.quotaBytes === null ? "unlimited" : `${Math.round(u.quotaBytes / 1048576)} MB`})`);
        if (problems.length) drift.push({ username: a.username, problems });
      }
      const recorded = new Set(records.map((a) => a.username));
      const notInDashboard = serverUsers.filter((u) => !recorded.has(u.username)).map((u) => u.username);
      return { missingOnServer, drift, notInDashboard, checked: records.length };
    },

    /** Every repair is explicit and per account. The dashboard record is the source of truth for settings. */
    repair(actor: Actor, input: { username: string; action: "push" | "forget" | "remove-from-server" }) {
      return exclusive(async () => {
        const record = await db.sshAccount.findUnique({ where: { username: input.username } });
        if (input.action === "push") {
          if (!record) throw new AccountError(404, "Account not found");
          await onServer(actor, record.username, async () => {
            await provider.setExpiry(record.username, record.expiresAt);
            await provider.setConnectionLimit(record.username, record.maxConnections);
            await provider.setQuota(record.username, mbToBytes(record.bandwidthLimitMb));
            await provider.setLocked(record.username, record.suspended);
          });
        } else if (input.action === "forget") {
          if (!record) throw new AccountError(404, "Account not found");
          if ((await provider.listUsers()).some((u) => u.username === record.username)) throw new AccountError(409, "That account exists on the server. Use delete instead.");
          await db.sshAccount.delete({ where: { id: record.id } });
        } else {
          if (record) throw new AccountError(409, "That account is recorded in the dashboard. Delete it there instead.");
          await onServer(actor, input.username, () => provider.deleteUser(input.username));
        }
        await db.auditLog.create({ data: entry("sync.repaired", actor, `${input.action}: ${input.username}`) });
      });
    },

    async list({ query = "", status }: { query?: string; status?: AccountStatus } = {}) {
      const q = query.trim().toLowerCase().slice(0, 32);
      const accounts = await db.sshAccount.findMany({
        where: status ? statusFilter(status) : {},
        orderBy: { username: "asc" },
      });
      // Matched here because SQL LIKE would treat "_", which usernames may contain, as a wildcard.
      const usage = await usageMap();
      return accounts.filter((a) => a.username.includes(q)).map((a) => toView(a, null, usage?.get(a.username)));
    },

    async counts() {
      const [total, active] = await Promise.all([db.sshAccount.count(), db.sshAccount.count({ where: statusFilter("active") })]);
      return { total, active, inactive: total - active };
    },

    async get(id: number) {
      const account = await find(id);
      const connections = await provider.countConnections(account.username).catch(() => null);
      return toView(account, connections, (await usageMap())?.get(account.username));
    },

    create(actor: Actor, input: { username: string; password: string; expiryDate: string; bandwidthLimitGb: number | null; maxConnections: number; description: string }) {
      return exclusive(async () => {
        const { username, password, maxConnections, description } = input;
        if (await db.sshAccount.findUnique({ where: { username } })) throw new AccountError(409, "That username already exists");
        const expiresAt = endOfDayUtc(input.expiryDate);
        await onServer(actor, username, () => provider.createUser({ username, password, expiresAt, maxConnections, quotaBytes: mbToBytes(gbToMb(input.bandwidthLimitGb)) }));
        try {
          const [account] = await db.$transaction([
            db.sshAccount.create({ data: { username, description, expiresAt, maxConnections, bandwidthLimitMb: gbToMb(input.bandwidthLimitGb) } }),
            db.auditLog.create({ data: entry("account.created", actor, username) }),
          ]);
          return toView(account);
        } catch (error) {
          await provider.deleteUser(username).catch(() => undefined);
          throw error;
        }
      });
    },

    setSuspended(actor: Actor, id: number, suspended: boolean) {
      return exclusive(async () => {
        const account = await find(id);
        if (account.suspended === suspended) throw new AccountError(409, suspended ? "Account is already suspended" : "Account is not suspended");
        return change(actor, account, suspended ? "account.suspended" : "account.reactivated", { suspended },
          () => provider.setLocked(account.username, suspended),
          () => provider.setLocked(account.username, account.suspended));
      });
    },

    resetPassword(actor: Actor, id: number, password: string) {
      return exclusive(async () => {
        const account = await find(id);
        if (password.toLowerCase() === account.username) throw new AccountError(400, "Password must not be the username");
        // The old password is not stored, so this step cannot be undone.
        return change(actor, account, "account.password_reset", { passwordChangedAt: new Date() },
          () => provider.setPassword(account.username, password));
      });
    },

    extendExpiry(actor: Actor, id: number, expiryDate: string) {
      return exclusive(async () => {
        const account = await find(id);
        const expiresAt = endOfDayUtc(expiryDate);
        if (expiresAt <= account.expiresAt) throw new AccountError(400, "The new expiry date must be later than the current one");
        return change(actor, account, "account.expiry_extended", { expiresAt },
          () => provider.setExpiry(account.username, expiresAt),
          () => provider.setExpiry(account.username, account.expiresAt));
      });
    },

    updateLimits(actor: Actor, id: number, input: { bandwidthLimitGb: number | null; maxConnections: number; description: string }) {
      return exclusive(async () => {
        const account = await find(id);
        const newQuota = mbToBytes(gbToMb(input.bandwidthLimitGb)), oldQuota = mbToBytes(account.bandwidthLimitMb);
        return change(actor, account, "account.limits_updated",
          { bandwidthLimitMb: gbToMb(input.bandwidthLimitGb), maxConnections: input.maxConnections, description: input.description },
          async () => {
            await provider.setConnectionLimit(account.username, input.maxConnections);
            try { await provider.setQuota(account.username, newQuota); }
            catch (error) { await provider.setConnectionLimit(account.username, account.maxConnections).catch(() => undefined); throw error; }
          },
          async () => { await provider.setConnectionLimit(account.username, account.maxConnections); await provider.setQuota(account.username, oldQuota); });
      });
    },

    /** Sets the measured usage back to zero (and lifts a data-limit block). */
    resetUsage(actor: Actor, id: number) {
      return exclusive(async () => {
        const account = await find(id);
        await onServer(actor, account.username, () => provider.resetUsage(account.username));
        await db.auditLog.create({ data: entry("account.usage_reset", actor, account.username) });
      });
    },

    remove(actor: Actor, id: number, confirmUsername: string) {
      return exclusive(async () => {
        const account = await find(id);
        if (confirmUsername !== account.username) throw new AccountError(400, "Type the exact username to confirm deletion");
        await onServer(actor, account.username, async () => {
          try { await provider.deleteUser(account.username); }
          catch (error) { if (!(error instanceof ProviderError && error.code === "missing")) throw error; }
        });
        await db.$transaction([
          db.sshAccount.delete({ where: { id } }),
          db.auditLog.create({ data: entry("account.deleted", actor, account.username) }),
        ]);
      });
    },
  };
}
