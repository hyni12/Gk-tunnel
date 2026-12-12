import net from "node:net";
import { ProviderError, type ProvisionInput, type ServerUser, type SshAccountProvider, type SshSession, type UsageEntry } from "./provider";

type Reply = { ok: boolean; code?: string; message?: string; [k: string]: unknown };

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Talks to the root-owned helper over a local socket. This process never gets root. */
export class HelperSshProvider implements SshAccountProvider {
  readonly name = "helper";
  readonly live = true;
  constructor(private readonly socketPath = process.env.GK_HELPER_SOCKET || "/run/gk-tunnel/helper.sock") {}

  private call(request: object): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection(this.socketPath);
      let data = "";
      socket.setTimeout(20000, () => socket.destroy(new Error("timeout")));
      socket.on("connect", () => socket.write(JSON.stringify(request) + "\n"));
      socket.on("data", (d) => (data += d));
      socket.on("error", () => reject(new ProviderError("failed", "The SSH management helper is not reachable")));
      socket.on("close", () => {
        try { resolve(JSON.parse(data) as Reply); } catch { reject(new ProviderError("failed", "Invalid reply from the SSH management helper")); }
      });
    });
  }

  private async ok(request: object): Promise<Reply> {
    const reply = await this.call(request);
    if (reply.ok) return reply;
    const code = reply.code === "exists" || reply.code === "missing" ? reply.code : "failed";
    throw new ProviderError(code, String(reply.message ?? "Operation failed"));
  }

  async createUser(i: ProvisionInput) {
    await this.ok({ op: "create", username: i.username, password: i.password, expiryDate: isoDay(i.expiresAt), maxConnections: i.maxConnections, quotaBytes: i.quotaBytes ?? null });
  }
  async setPassword(username: string, password: string) { await this.ok({ op: "setPassword", username, password }); }
  async setLocked(username: string, locked: boolean) { await this.ok({ op: "setLocked", username, locked }); }
  async setExpiry(username: string, expiresAt: Date) { await this.ok({ op: "setExpiry", username, expiryDate: isoDay(expiresAt) }); }
  async setConnectionLimit(username: string, maxConnections: number) { await this.ok({ op: "setLimit", username, maxConnections }); }
  async deleteUser(username: string) { await this.ok({ op: "delete", username }); }
  async listSessions(username?: string): Promise<SshSession[]> {
    return ((await this.ok({ op: "sessions", username })).sessions as SshSession[]) ?? [];
  }
  async disconnectUser(username: string): Promise<number> { return Number((await this.ok({ op: "disconnect", username })).closed ?? 0); }
  async setQuota(username: string, bytes: number | null) { await this.ok({ op: "setQuota", username, bytes }); }
  async resetUsage(username: string) { await this.ok({ op: "resetUsage", username }); }
  async getUsage(): Promise<UsageEntry[]> { return ((await this.ok({ op: "usage" })).users as UsageEntry[]) ?? []; }
  async listUsers(): Promise<ServerUser[]> { return ((await this.ok({ op: "list" })).users as ServerUser[]) ?? []; }
  async countConnections(username: string) { return (await this.listSessions(username)).length; }
}
