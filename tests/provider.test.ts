// Unit tests: mock provider, disabled provider, account service failure handling.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "gk-unit-"));
process.env.DATABASE_URL = `file:${join(dir, "unit.db")}`;
execFileSync("node", ["scripts/migrate.mjs"], { env: process.env });

const load = async () => ({
  ...(await import("../src/lib/server/db")),
  ...(await import("../src/lib/server/ssh/mock-provider")),
  ...(await import("../src/lib/server/ssh")),
  ...(await import("../src/lib/server/ssh/provider")),
  ...(await import("../src/lib/server/account-service")),
  ...(await import("../src/lib/server/password")),
});

after(async () => { await (await load()).db.$disconnect(); rmSync(dir, { recursive: true, force: true }); });

const input = { username: "unit_user", password: "unit-test-password", expiresAt: new Date("2030-01-01"), maxConnections: 1 };

test("mock provider: full lifecycle, hashed password, typed errors", async () => {
  const { db, MockSshProvider, ProviderError, verifyPassword } = await load();
  const mock = new MockSshProvider();
  const row = () => db.mockSshUser.findUniqueOrThrow({ where: { username: input.username } });
  const code = (expected: string) => (e: unknown) => e instanceof ProviderError && e.code === expected;
  assert.equal(mock.live, false);
  await mock.createUser(input);
  await assert.rejects(mock.createUser(input), code("exists"));
  assert.ok(await verifyPassword(input.password, (await row()).passwordHash));
  await mock.setPassword(input.username, "another-password");
  assert.ok(await verifyPassword("another-password", (await row()).passwordHash));
  await mock.setLocked(input.username, true);
  await mock.setExpiry(input.username, new Date("2031-01-01"));
  await mock.setConnectionLimit(input.username, 9);
  const state = await row();
  assert.deepEqual([state.locked, state.expiresAt.getUTCFullYear(), state.maxConnections], [true, 2031, 9]);
  assert.equal(await mock.countConnections(), null);
  await mock.deleteUser(input.username);
  await assert.rejects(mock.deleteUser(input.username), code("missing"));
  await assert.rejects(mock.setLocked(input.username, false), code("missing"));
});

const create = { username: "svc_user", password: "unit-test-password", expiryDate: "2030-01-01", bandwidthLimitGb: 10, maxConnections: 1, description: "" };

test("unsupported SSH_PROVIDER refuses changes and writes no account", async () => {
  const { db, getSshProvider, createAccountService, AccountError } = await load();
  process.env.SSH_PROVIDER = "linux";
  try {
    assert.equal(getSshProvider().name, "disabled");
    await assert.rejects(createAccountService(getSshProvider()).create({}, create), (e: unknown) => e instanceof AccountError && e.status === 409);
    assert.equal(await db.sshAccount.count(), 0);
  } finally { delete process.env.SSH_PROVIDER; }
});

test("unexpected provider failure leaves the record unchanged and leaks no detail", async () => {
  const { db, MockSshProvider, createAccountService, AccountError } = await load();
  const mock = new MockSshProvider();
  const account = await createAccountService(mock).create({}, create);
  mock.setLocked = async () => { throw new Error("secret internal detail"); };
  await assert.rejects(createAccountService(mock).setSuspended({}, account.id, true),
    (e: unknown) => e instanceof AccountError && e.status === 502 && !e.message.includes("secret"));
  assert.equal((await db.sshAccount.findUniqueOrThrow({ where: { id: account.id } })).suspended, false);
});
