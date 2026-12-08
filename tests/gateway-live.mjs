// Gateway tests: protocol behaviour with a fake target, then real OpenSSH through the gateway using an NPV-style client.
// Run as root on a disposable machine.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import net from "node:net";
if (process.getuid?.() !== 0) { console.log("Must run as root."); process.exit(2); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), "gk-gw-")); const procs = []; let passed = 0, failed = 0;
const test = async (n, f) => { try { await f(); passed++; console.log("PASS " + n); } catch (e) { failed++; console.log(`FAIL ${n}\n     ${String(e.message).split("\n").slice(0, 3).join("\n     ")}`); } };
const gw = (port, target, extra = {}) => { const p = spawn("node", ["gateway/gk-ws-gateway.mjs"], { env: { ...process.env, GK_GW_PORT: String(port), GK_TARGET_PORT: String(target), ...extra }, stdio: "ignore" }); procs.push(p); return p; };
const payload = (path = "/ws", up = "websocket") => `GET ${path} HTTP/1.1\r\nHost: gktunnel.duckdns.org\r\nUpgrade: ${up}\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`;
const raw = (port, text, waitMs = 700) => new Promise((res) => { const s = net.connect(port, "127.0.0.1"); let d = ""; s.on("connect", () => s.write(text)); s.on("data", (x) => (d += x)); s.on("error", () => {}); setTimeout(() => { s.destroy(); res(d); }, waitMs); });
const GROUP = "gkt-gw", USER = "gkt_gwuser", PASS = "Gateway-pass-1";
try {
  // fake target: sends an SSH-like banner first, then echoes
  const fake = net.createServer((c) => { c.write("SSH-2.0-Fake\r\n"); c.on("data", (d) => c.write(d)); c.on("error", () => {}); }).listen(2401, "127.0.0.1");
  gw(2501, 2401); gw(2502, 2499 /* nothing listens */); gw(2503, 2401, { GK_GW_MAX_CONN: "1" }); gw(2504, 2401, { GK_GW_IDLE_MS: "1500" });
  await sleep(1200);
  await test("valid payload gets 101, then raw bytes flow both ways (no WebSocket framing)", async () => {
    const r = await raw(2501, payload() + "HELLO\r\n"); assert.match(r, /^HTTP\/1\.1 101 Switching Protocols/); assert.match(r, /Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=/);
    assert.ok(r.includes("\r\n\r\nSSH-2.0-Fake\r\n"), "banner must follow the headers unframed"); assert.ok(r.endsWith("HELLO\r\n"), "echo of bytes sent in the same packet as the payload");
  });
  await test("wrong path, missing Upgrade and plain browser requests are refused", async () => {
    assert.match(await raw(2501, payload("/other")), /^HTTP\/1\.1 404/); assert.match(await raw(2501, payload("/ws", "h2c")), /^HTTP\/1\.1 404/);
    assert.match(await raw(2501, "GET /ws HTTP/1.1\r\nHost: x\r\n\r\n"), /^HTTP\/1\.1 404/); assert.match(await raw(2501, "garbage\r\n\r\n"), /400/);
  });
  await test("target down gives 502 and never 101", async () => { const r = await raw(2502, payload()); assert.match(r, /^HTTP\/1\.1 502/); assert.ok(!r.includes("101")); });
  await test("connection cap: second simultaneous tunnel gets 503", async () => {
    const a = net.connect(2503, "127.0.0.1"); a.on("error", () => {}); a.write(payload()); await sleep(500);
    assert.match(await raw(2503, payload()), /^HTTP\/1\.1 503/); a.destroy(); await sleep(400); assert.match(await raw(2503, payload()), /^HTTP\/1\.1 101/);
  });
  await test("idle tunnels are closed by the gateway", async () => {
    const s = net.connect(2504, "127.0.0.1"); let closed = false; s.on("close", () => (closed = true)); s.on("error", () => {}); s.resume(); s.write(payload()); await sleep(3500); assert.equal(closed, true);
  });
  await test("clients cannot choose the destination (no host/port in request is honoured)", async () => {
    const r = await raw(2501, `GET http://127.0.0.1:22/ws HTTP/1.1\r\nHost: 127.0.0.1:22\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n`); assert.ok(!r.includes("SSH-2.0-OpenSSH"));
  });
  fake.close();

  // Real OpenSSH behind the gateway
  execFileSync("groupadd", [GROUP]); execFileSync("useradd", ["-M", "-N", "-g", GROUP, "-d", "/nonexistent", "-s", "/usr/sbin/nologin", USER]); execFileSync("chpasswd", [], { input: `${USER}:${PASS}\n` });
  mkdirSync("/run/sshd", { recursive: true });
  writeFileSync(join(dir, "sshd_config"), `Port 2402\nListenAddress 127.0.0.1\nPidFile ${dir}/p\nUsePAM yes\nPasswordAuthentication yes\nPubkeyAuthentication no\nAllowGroups ${GROUP}\nAllowTcpForwarding yes\nPermitTTY no\n`);
  procs.push(spawn("/usr/sbin/sshd", ["-D", "-e", "-f", join(dir, "sshd_config")], { stdio: "ignore" })); gw(2505, 2402); await sleep(1500);
  const sshThroughGateway = async (password, ms = 5000) => {
    const c = spawn("sshpass", ["-e", "ssh", "-v", "-N", "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null", "-o", "PreferredAuthentications=password", "-o", "PubkeyAuthentication=no",
      "-o", `ProxyCommand=node tests/npv-sim.mjs 127.0.0.1 2505`, `${USER}@gateway.test`], { env: { ...process.env, SSHPASS: password }, stdio: ["ignore", "ignore", "pipe"] });
    let err = ""; c.stderr.on("data", (d) => (err += d)); await sleep(ms); const alive = c.exitCode === null; c.kill(); await sleep(400);
    return { ok: alive && /Authenticated to/.test(err), err };
  };
  await test("real OpenSSH logs in through the gateway with an NPV-style client", async () => { const r = await sshThroughGateway(PASS); assert.equal(r.ok, true, r.err.slice(-300)); });
  await test("real OpenSSH with a wrong password is refused through the gateway", async () => { assert.equal((await sshThroughGateway("wrong-password-1")).ok, false); });
} finally {
  for (const p of procs) { try { p.kill("SIGKILL"); } catch {} }
  try { execFileSync("userdel", [USER]); } catch {} try { execFileSync("groupdel", [GROUP]); } catch {}
  rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
