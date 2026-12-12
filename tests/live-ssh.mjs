// Real SSH test: a live sshd (private port) with the customer-style settings, real logins, real enforcement.
// Creates and removes real Linux users and a temporary sshd: run as root on a disposable machine only.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import net from "node:net";

if (process.getuid?.() !== 0) { console.log("Must run as root on a disposable machine."); process.exit(2); }
const dir = mkdtempSync(join(tmpdir(), "gk-live-"));
const GROUP = "gkt-live", PORT = 2299, SOCK = join(dir, "h.sock");
const helperEnv = { GK_HELPER_SOCKET: SOCK, GK_GROUP: GROUP, GK_SOCKET_GROUP: "root", GK_STATE_DIR: join(dir, "state"), GK_ENFORCE_MS: "1000", GK_USAGE_MS: "500", GK_SSHD_PORT: String(PORT) };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rpc = (req) => new Promise((res, rej) => { const s = net.createConnection(SOCK); let d = ""; s.on("connect", () => s.write(JSON.stringify(req) + "\n")); s.on("data", (x) => (d += x)); s.on("error", rej); s.on("close", () => res(JSON.parse(d))); });
const sessions = async (u) => (await rpc({ op: "sessions", username: u })).sessions.length;
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

let passed = 0, failed = 0; const procs = [];
async function test(name, fn) { try { await fn(); passed++; console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${String(e.message).split("\n").slice(0, 4).join("\n     ")}`); } }

/** Opens a real SSH tunnel with password auth; resolves true if authentication succeeded and it stays up. */
let lport = 23000;
function connect(user, password, target = "127.0.0.1:22") {
  const port = lport++;
  const child = spawn("sshpass", ["-e", "ssh", "-v", "-N", "-p", String(PORT), "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null",
    "-o", "PreferredAuthentications=password", "-o", "PubkeyAuthentication=no", "-o", "ConnectTimeout=5", "-L", `127.0.0.1:${port}:${target}`, `${user}@127.0.0.1`],
    { env: { ...process.env, SSHPASS: password }, stdio: ["ignore", "ignore", "pipe"] });
  let err = ""; child.stderr.on("data", (d) => (err += d)); procs.push(child);
  return { child, lport: port, err: () => err, alive: () => child.exitCode === null && child.signalCode === null };
}
async function loginWorks(user, password) {
  const c = connect(user, password); await sleep(4500);
  const ok = c.alive() && /Authenticated to/.test(c.err()); c.child.kill(); await sleep(300); return ok;
}

const MB = 1024 * 1024;
const sink = net.createServer((c) => { c.on("error", () => {}); c.on("data", () => {}); c.write(Buffer.alloc(Number(process.env.SINK_BYTES || 6 * MB))); }).listen(2398, "127.0.0.1");
/** Pulls data through an open tunnel; resolves with the bytes received before the connection ended or the wait ran out. */
const pull = (port, waitMs) => new Promise((res) => { let n = 0; const s = net.connect(port, "127.0.0.1"); s.on("data", (d) => (n += d.length)); s.on("error", () => {}); s.on("close", () => res(n)); setTimeout(() => { s.destroy(); res(n); }, waitMs); });
const usageOf = async (u) => (await rpc({ op: "usage" })).users.find((x) => x.username === u);

const setup = async () => {
  execFileSync("groupadd", [GROUP]); mkdirSync("/run/sshd", { recursive: true });
  writeFileSync(join(dir, "sshd_config"), `Port ${PORT}\nListenAddress 127.0.0.1\nPidFile ${dir}/sshd.pid\nLogLevel VERBOSE\nUsePAM yes\nPasswordAuthentication yes\nKbdInteractiveAuthentication no\nPubkeyAuthentication no\nAuthenticationMethods password\nPermitRootLogin no\nAllowGroups ${GROUP}\nAllowTcpForwarding yes\nPermitTTY no\nX11Forwarding no\nAllowAgentForwarding no\nMaxAuthTries 3\nLoginGraceTime 30\n`);
  const sshd = spawn("/usr/sbin/sshd", ["-D", "-e", "-f", join(dir, "sshd_config")], { stdio: "ignore" }); procs.push(sshd);
  const helper = spawn("node", ["helper/gk-helper.mjs"], { env: { ...process.env, ...helperEnv }, stdio: "ignore" }); procs.push(helper);
  for (let i = 0; i < 50 && !(existsSync(SOCK)); i++) await sleep(100);
  await sleep(500);
};

try {
  await setup();
  const create = (u, over = {}) => rpc({ op: "create", username: u, password: "Live-pass-one-1", expiryDate: day(30), maxConnections: 2, ...over });

  await test("real account: correct password connects, wrong password is refused", async () => {
    assert.equal((await create("gkt_live1")).ok, true);
    assert.equal(await loginWorks("gkt_live1", "Live-pass-one-1"), true);
    assert.equal(await loginWorks("gkt_live1", "wrong-password-x"), false);
  });
  await test("connection monitoring reports the real open session and forgets it after disconnect", async () => {
    const c = connect("gkt_live1", "Live-pass-one-1"); await sleep(2500);
    assert.equal(await sessions("gkt_live1"), 1);
    c.child.kill(); await sleep(1500);
    assert.equal(await sessions("gkt_live1"), 0);
  });
  await test("connection limit: the extra connection is closed by the server", async () => {
    await rpc({ op: "setLimit", username: "gkt_live1", maxConnections: 1 });
    const a = connect("gkt_live1", "Live-pass-one-1"); await sleep(2500);
    const b = connect("gkt_live1", "Live-pass-one-1"); await sleep(5000);
    assert.equal(await sessions("gkt_live1"), 1);
    assert.equal(a.alive(), true, "the older connection should stay"); assert.equal(b.alive(), false, "the newer connection should be closed");
    a.child.kill(); await sleep(1200);
  });
  await test("administrator can disconnect a session", async () => {
    const c = connect("gkt_live1", "Live-pass-one-1"); await sleep(2500);
    assert.equal((await rpc({ op: "disconnect", username: "gkt_live1" })).closed, 1); await sleep(1200);
    assert.equal(c.alive(), false); assert.equal(await sessions("gkt_live1"), 0);
  });
  await test("suspension: open connection is dropped and new logins are refused; reactivation restores access", async () => {
    const c = connect("gkt_live1", "Live-pass-one-1"); await sleep(2500); assert.equal(c.alive(), true);
    await rpc({ op: "setLocked", username: "gkt_live1", locked: true }); await sleep(1500);
    assert.equal(c.alive(), false); assert.equal(await loginWorks("gkt_live1", "Live-pass-one-1"), false);
    await rpc({ op: "setLocked", username: "gkt_live1", locked: false });
    assert.equal(await loginWorks("gkt_live1", "Live-pass-one-1"), true);
  });
  await test("password reset: old password stops working, new one works", async () => {
    assert.equal((await rpc({ op: "setPassword", username: "gkt_live1", password: "Live-pass-two-2" })).ok, true);
    assert.equal(await loginWorks("gkt_live1", "Live-pass-one-1"), false);
    assert.equal(await loginWorks("gkt_live1", "Live-pass-two-2"), true);
  });
  await test("expiry: an account valid through today still works; one that expired yesterday is refused, even when already connected", async () => {
    await rpc({ op: "setExpiry", username: "gkt_live1", expiryDate: day(0) });
    assert.equal(await loginWorks("gkt_live1", "Live-pass-two-2"), true);
    const c = connect("gkt_live1", "Live-pass-two-2"); await sleep(2500); assert.equal(c.alive(), true);
    await rpc({ op: "setExpiry", username: "gkt_live1", expiryDate: day(-1) }); await sleep(2000);
    assert.equal(c.alive(), false); assert.equal(await loginWorks("gkt_live1", "Live-pass-two-2"), false);
  });
  await test("data usage: bytes carried by the customer's real connection are counted", async () => {
    await rpc({ op: "setExpiry", username: "gkt_live1", expiryDate: day(30) }); await rpc({ op: "resetUsage", username: "gkt_live1" });
    const c = connect("gkt_live1", "Live-pass-two-2", "127.0.0.1:2398"); await sleep(4500); assert.equal(c.alive(), true, c.err().slice(-200));
    const got = await pull(c.lport, 6000); await sleep(1500);
    const u = (await usageOf("gkt_live1")).bytes; c.child.kill(); await sleep(800);
    assert.ok(got >= 6 * MB, `client received ${got}`); assert.ok(u >= 6 * MB && u < 7.5 * MB, `counted ${u} for ${got} received`);
    const after = (await usageOf("gkt_live1")).bytes; await sleep(1500); assert.equal((await usageOf("gkt_live1")).bytes, after, "usage must not grow with no traffic");
  });
  await test("data limit: at the limit the connection is cut and logins are refused; raising the limit restores access", async () => {
    await rpc({ op: "resetUsage", username: "gkt_live1" }); await rpc({ op: "setQuota", username: "gkt_live1", bytes: 3 * MB });
    const c = connect("gkt_live1", "Live-pass-two-2", "127.0.0.1:2398"); await sleep(4500); assert.equal(c.alive(), true);
    await pull(c.lport, 5000); await sleep(1500);
    assert.equal(c.alive(), false, "the connection should have been closed at the limit");
    const u = await usageOf("gkt_live1"); assert.equal(u.overQuota, true); assert.ok(u.bytes >= 3 * MB);
    assert.equal(await loginWorks("gkt_live1", "Live-pass-two-2"), false);
    const listed = (await rpc({ op: "list" })).users.find((x) => x.username === "gkt_live1"); assert.equal(listed.locked, false, "a quota lock is not an administrator suspension"); assert.equal(listed.overQuota, true);
    await rpc({ op: "setQuota", username: "gkt_live1", bytes: 500 * MB });
    assert.equal((await usageOf("gkt_live1")).overQuota, false); assert.equal(await loginWorks("gkt_live1", "Live-pass-two-2"), true);
  });
  await test("data limit: reset usage restores access; removing the limit means unlimited; suspension and limit do not undo each other", async () => {
    await rpc({ op: "setQuota", username: "gkt_live1", bytes: 1 * MB });
    const c = connect("gkt_live1", "Live-pass-two-2", "127.0.0.1:2398"); await sleep(4500); await pull(c.lport, 4000); await sleep(1500);
    assert.equal((await usageOf("gkt_live1")).overQuota, true); c.child.kill();
    await rpc({ op: "resetUsage", username: "gkt_live1" }); await rpc({ op: "setQuota", username: "gkt_live1", bytes: 50 * MB });
    assert.equal((await usageOf("gkt_live1")).overQuota, false); assert.equal(await loginWorks("gkt_live1", "Live-pass-two-2"), true);
    await rpc({ op: "setLocked", username: "gkt_live1", locked: true }); await rpc({ op: "setQuota", username: "gkt_live1", bytes: 1 * MB });
    await rpc({ op: "setQuota", username: "gkt_live1", bytes: 500 * MB });
    assert.equal(await loginWorks("gkt_live1", "Live-pass-two-2"), false, "still suspended after the limit was raised");
    assert.equal((await rpc({ op: "list" })).users.find((x) => x.username === "gkt_live1").locked, true);
    await rpc({ op: "setLocked", username: "gkt_live1", locked: false }); assert.equal(await loginWorks("gkt_live1", "Live-pass-two-2"), true);
    await rpc({ op: "setQuota", username: "gkt_live1", bytes: null }); assert.equal((await usageOf("gkt_live1")).quotaBytes, null);
  });
  await test("data limit: invalid values and unmanaged users are refused", async () => {
    for (const bytes of [0, -5, 1.5, "10", 2 ** 60]) assert.equal((await rpc({ op: "setQuota", username: "gkt_live1", bytes })).ok, false, String(bytes));
    assert.equal((await rpc({ op: "setQuota", username: "root", bytes: 5 })).ok, false);
  });
  await test("a user outside the managed group cannot log in or be managed", async () => {
    execFileSync("useradd", ["-M", "-s", "/usr/sbin/nologin", "gkt_other"]); execFileSync("chpasswd", [], { input: "gkt_other:Other-pass-123\n" });
    try {
      assert.equal(await loginWorks("gkt_other", "Other-pass-123"), false, "login by user outside group");
      const r = await rpc({ op: "delete", username: "gkt_other" }); assert.equal(r.ok, false, "helper delete: " + JSON.stringify(r));
    } finally { execFileSync("userdel", ["gkt_other"]); }
  });
  await test("delete: open connection dropped, account gone, login refused", async () => {
    const c = connect("gkt_live1", "Live-pass-two-2"); /* expired: will not connect */ await sleep(500); c.child.kill();
    await rpc({ op: "setExpiry", username: "gkt_live1", expiryDate: day(10) });
    const d = connect("gkt_live1", "Live-pass-two-2"); await sleep(2500); assert.equal(d.alive(), true);
    assert.equal((await rpc({ op: "delete", username: "gkt_live1" })).ok, true); await sleep(1000);
    assert.equal(d.alive(), false); assert.equal(await loginWorks("gkt_live1", "Live-pass-two-2"), false);
    assert.equal((await rpc({ op: "list" })).users.length, 0);
  });
} finally {
  sink.close(); for (const p of procs) { try { p.kill("SIGKILL"); } catch {} }
  const out = (await rpc({ op: "list" }).catch(() => ({ users: [] }))).users;
  for (const u of out) { try { execFileSync("userdel", [u.username]); } catch {} }
  try { execFileSync("groupdel", [GROUP]); } catch {}
  rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
