// Real-server tests: the helper changes actual Linux accounts, so this must run as root on a disposable machine.
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

const GROUP = "gkt-unit";
const dir = mkdtempSync(join(tmpdir(), "gk-unit-"));
const env = { GK_HELPER_SOCKET: join(dir, "h.sock"), GK_GROUP: GROUP, GK_SOCKET_GROUP: "root", GK_STATE_DIR: join(dir, "state"), GK_ENFORCE_MS: "1000" };
Object.assign(process.env, env, { DATABASE_URL: `file:${join(dir, "unit.db")}`, SSH_PROVIDER: "helper" });
let helper: ChildProcess;
const lines = (f: string) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => l.split(":"));
const shadow = (u: string) => lines("/etc/shadow").find((l) => l[0] === u);
const names = () => { const gid = lines("/etc/group").find((g) => g[0] === GROUP)![2]; return lines("/etc/passwd").filter((p) => p[3] === gid).map((p) => p[0]); };

before(async () => {
  if (process.getuid?.() !== 0) throw new Error("Run as root on a disposable machine");
  execFileSync("groupadd", [GROUP]);
  execFileSync("node", ["scripts/migrate.mjs"], { env: process.env });
  helper = spawn("node", ["helper/gk-helper.mjs"], { env: { ...process.env, ...env }, stdio: "ignore" });
  for (let i = 0; i < 50 && !existsSync(env.GK_HELPER_SOCKET); i++) await new Promise((r) => setTimeout(r, 100));
});
after(() => {
  helper?.kill();
  for (const u of names()) { try { execFileSync("userdel", [u]); } catch { /* */ } }
  try { execFileSync("groupdel", [GROUP]); } catch { /* */ }
  rmSync(dir, { recursive: true, force: true });
});

const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;
const input = { username: "gkt_user", password: "unit-test-password", expiresAt: new Date("2030-01-01T23:59:59Z"), maxConnections: 2 };

test("helper provider: full lifecycle changes the real Linux account", async () => {
  const { HelperSshProvider } = await import("../src/lib/server/ssh/helper-provider");
  const p = new HelperSshProvider();
  assert.equal(p.live, true);
  await p.createUser(input);
  assert.deepEqual(names(), ["gkt_user"]);
  const pw1 = shadow("gkt_user")![1];
  assert.match(pw1, /^\$/);
  assert.equal(Number(shadow("gkt_user")![7]) * 86_400_000, Date.UTC(2030, 0, 2)); // valid through 2030-01-01
  assert.equal(execFileSync("getent", ["passwd", "gkt_user"]).toString().includes("/usr/sbin/nologin"), true);
  await assert.rejects(p.createUser(input), code("exists"));
  await p.setPassword("gkt_user", "another-password-1");
  assert.notEqual(shadow("gkt_user")![1], pw1);
  await p.setLocked("gkt_user", true);
  assert.equal(shadow("gkt_user")![1].startsWith("!"), true);
  await p.setPassword("gkt_user", "another-password-2"); // must stay locked
  assert.equal(shadow("gkt_user")![1].startsWith("!"), true);
  await p.setLocked("gkt_user", false);
  assert.equal(shadow("gkt_user")![1].startsWith("!"), false);
  await p.setExpiry("gkt_user", new Date("2031-06-30T23:59:59Z"));
  assert.equal(Number(shadow("gkt_user")![7]) * 86_400_000, Date.UTC(2031, 6, 1));
  await p.setConnectionLimit("gkt_user", 5);
  assert.equal(JSON.parse(readFileSync(join(env.GK_STATE_DIR, "limits.json"), "utf8")).gkt_user, 5);
  assert.deepEqual(await p.listSessions(), []);
  assert.equal(await p.countConnections("gkt_user"), 0);
  await p.deleteUser("gkt_user");
  assert.deepEqual(names(), []);
  await assert.rejects(p.deleteUser("gkt_user"), code("missing"));
});

test("helper refuses unsafe requests and never touches users outside its group", async () => {
  const { HelperSshProvider } = await import("../src/lib/server/ssh/helper-provider");
  const p = new HelperSshProvider();
  for (const u of ["root", "bin", "ab", "Bad", "a;id", "../x", "systemd-x"]) await assert.rejects(p.createUser({ ...input, username: u }), code("failed"), u);
  await assert.rejects(p.setPassword("root", "unit-test-password"), code("failed"));
  await assert.rejects(p.deleteUser("nobody"), code("failed"));
  const before = shadow("root")![1];
  await assert.rejects(p.setLocked("root", true));
  assert.equal(shadow("root")![1], before);
  await assert.rejects(p.createUser({ ...input, username: "gkt_x", password: "short" }), code("failed"));
  await assert.rejects(p.createUser({ ...input, username: "gkt_x", maxConnections: 0 }), code("failed"));
  assert.deepEqual(names(), []);
  const net = await import("node:net");
  const raw = (text: string) => new Promise<string>((res) => { const s = net.createConnection(env.GK_HELPER_SOCKET); let d = ""; s.on("connect", () => s.write(text)); s.on("data", (x) => (d += x)); s.on("close", () => res(d)); });
  assert.match(await raw('{"op":"exec","cmd":"id"}\n'), /Unknown operation/);
  assert.match(await raw('{"op":"constructor"}\n'), /Unknown operation/);
  assert.match(await raw('not json\n'), /Bad request/);
});

test("unreachable helper and unsupported provider fail safely", async () => {
  const { HelperSshProvider } = await import("../src/lib/server/ssh/helper-provider");
  await assert.rejects(new HelperSshProvider(join(dir, "none.sock")).createUser(input), code("failed"));
  process.env.SSH_PROVIDER = "mock";
  try {
    const { getSshProvider } = await import("../src/lib/server/ssh");
    assert.equal(getSshProvider().name, "disabled");
    await assert.rejects(getSshProvider().deleteUser("x"), code("disabled"));
  } finally { process.env.SSH_PROVIDER = "helper"; }
});

test("account service: a failed server step leaves the record unchanged and leaks no detail", async () => {
  const { db } = await import("../src/lib/server/db");
  const { createAccountService, AccountError } = await import("../src/lib/server/account-service");
  const { HelperSshProvider } = await import("../src/lib/server/ssh/helper-provider");
  const real = new HelperSshProvider();
  const svc = createAccountService(real);
  const account = await svc.create({}, { username: "gkt_svc", password: "unit-test-password", expiryDate: "2030-01-01", bandwidthLimitGb: 10, maxConnections: 1, description: "" });
  const failing = Object.assign(Object.create(real), { setLocked: async () => { throw new Error("secret internal detail"); } });
  await assert.rejects(createAccountService(failing).setSuspended({}, account.id, true), (e: unknown) => e instanceof AccountError && e.status === 502 && !e.message.includes("secret"));
  assert.equal((await db.sshAccount.findUniqueOrThrow({ where: { id: account.id } })).suspended, false);
  await svc.remove({}, account.id, "gkt_svc");
  assert.deepEqual(names(), []);
  await db.$disconnect();
});

test("audit log is capped and repeated events are recorded once per window", async () => {
  const { db } = await import("../src/lib/server/db");
  const { audit, auditOnce, AUDIT_KEEP } = await import("../src/lib/server/audit");
  await db.auditLog.deleteMany();
  await db.auditLog.create({ data: { id: 1, action: "auth.login" } });
  await db.auditLog.create({ data: { id: AUDIT_KEEP + 5, action: "auth.login" } });
  await audit("auth.logout");
  assert.equal(await db.auditLog.findUnique({ where: { id: 1 } }), null);
  for (let i = 0; i < 5; i++) await auditOnce("auth.rate_limited", 60_000, "192.0.2.1");
  assert.equal(await db.auditLog.count({ where: { action: "auth.rate_limited" } }), 1);
  await db.$disconnect();
});
