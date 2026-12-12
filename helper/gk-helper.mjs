#!/usr/bin/env node
/**
 * GK Tunnel privileged helper. Runs as root, listens on a local socket and performs
 * ONLY the fixed operations below on accounts inside one dedicated group.
 * No shell is ever used, arguments are validated, and passwords go in on stdin only.
 * Nothing sent by a browser reaches this file except as validated fields.
 */
import { spawn } from "node:child_process";
import { chmodSync, chownSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";

process.umask(0o077);
const SOCKET = process.env.GK_HELPER_SOCKET || "/run/gk-tunnel/helper.sock";
const GROUP = process.env.GK_GROUP || "gktunnel-users";
const SOCKET_GROUP = process.env.GK_SOCKET_GROUP || "gktunnel";
const STATE_DIR = process.env.GK_STATE_DIR || "/var/lib/gk-helper";
const NOLOGIN = process.env.GK_NOLOGIN || "/usr/sbin/nologin";
const ENFORCE_MS = Number(process.env.GK_ENFORCE_MS || 5000);
const USAGE_MS = Number(process.env.GK_USAGE_MS || 2000);
const SSHD_PORT = Number(process.env.GK_SSHD_PORT || 2222);
const NAME = /^[a-z][a-z0-9_-]{2,31}$/;
const RESERVED = new Set(["root", "daemon", "bin", "sys", "sync", "games", "man", "mail", "news", "uucp", "proxy", "backup", "list", "irc", "gnats", "nobody", "sshd", "ubuntu", "opc", "admin", "administrator", "sudo", "wheel", "adm", "staff", "users", "nginx", "www-data", "messagebus", "syslog", "gktunnel", "snapd", "lxd"]);
const log = (...a) => console.log(new Date().toISOString(), ...a); // never log passwords

class Refused extends Error { constructor(code, message) { super(message); this.code = code; } }

// ---- system helpers --------------------------------------------------------------
function run(cmd, args, input) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"], env: { PATH: "/usr/sbin:/usr/bin:/sbin:/bin", LC_ALL: "C" } });
    let out = "", err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 15000);
    child.stdout.on("data", (d) => (out += d)); child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, out, err }); });
    child.on("error", (e) => { clearTimeout(timer); resolve({ code: -1, out, err: e.message }); });
    child.stdin.on("error", () => {}); child.stdin.end(input ?? "");
  });
}
async function must(cmd, args, input) {
  const r = await run(cmd, args, input);
  if (r.code !== 0) throw new Refused("failed", `${cmd} failed (${r.code}): ${r.err.trim().slice(0, 200)}`);
  return r;
}
const lines = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => l.split(":"));
const groupInfo = () => {
  const g = lines("/etc/group").find((f) => f[0] === GROUP);
  if (!g) throw new Refused("failed", `Group ${GROUP} does not exist on this server`);
  return { gid: g[2], members: (g[3] || "").split(",").filter(Boolean) };
};
function managed() {
  const { gid, members } = groupInfo();
  return lines("/etc/passwd").filter((f) => (f[3] === gid || members.includes(f[0])) && Number(f[2]) >= 1000).map((f) => f[0]);
}
const shadow = (user) => lines("/etc/shadow").find((f) => f[0] === user);
const userExists = (user) => lines("/etc/passwd").some((f) => f[0] === user);

// ---- validation -------------------------------------------------------------------
function username(v) {
  if (typeof v !== "string" || !NAME.test(v) || RESERVED.has(v) || v.startsWith("systemd")) throw new Refused("invalid", "Invalid username");
  return v;
}
function password(v) {
  if (typeof v !== "string" || v.length < 10 || v.length > 128 || !/^[\x20-\x7e]+$/.test(v)) throw new Refused("invalid", "Invalid password");
  return v;
}
function date(v) {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) throw new Refused("invalid", "Invalid date");
  return v;
}
function limit(v) {
  if (!Number.isInteger(v) || v < 1 || v > 100) throw new Refused("invalid", "Invalid connection limit");
  return v;
}
/** An account valid "through" day D is blocked by Linux from day D+1. */
const shadowExpiry = (d) => new Date(new Date(`${d}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
function mustManage(user) {
  username(user);
  if (!userExists(user)) throw new Refused("missing", "That user does not exist on the server");
  if (!managed().includes(user)) throw new Refused("invalid", "That user is not managed by GK Tunnel");
  return user;
}

// ---- state (connection limits) ----------------------------------------------------
const stateFile = () => join(STATE_DIR, "limits.json");
const readLimits = () => { try { return JSON.parse(readFileSync(stateFile(), "utf8")); } catch { return {}; } };
function writeLimits(obj) {
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(stateFile() + ".tmp", JSON.stringify(obj)); renameSync(stateFile() + ".tmp", stateFile());
}

// ---- usage and quota state ---------------------------------------------------------
// usage: bytes carried (both directions) by each customer's SSH connections, measured from kernel TCP counters.
// quota: byte limit or absent. quotaLocked: account is locked because the quota was reached. suspended: admin suspension.
const usageFile = () => join(STATE_DIR, "state.json");
function loadState() {
  try { const o = JSON.parse(readFileSync(usageFile(), "utf8")); return { usage: o.usage ?? {}, quota: o.quota ?? {}, quotaLocked: o.quotaLocked ?? {}, suspended: o.suspended ?? {} }; }
  catch { return { usage: {}, quota: {}, quotaLocked: {}, suspended: {} }; }
}
let state = loadState();
function saveState() {
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(usageFile() + ".tmp", JSON.stringify(state)); renameSync(usageFile() + ".tmp", usageFile());
}
const forget = (user) => { for (const k of ["usage", "quota", "quotaLocked", "suspended"]) delete state[k][user]; saveState(); };
const shadowLocked = (user) => /^!/.test(shadow(user)?.[1] ?? "");
/** Admin suspension. Accounts locked before this state existed count as suspended unless the quota locked them. */
const isSuspended = (user) => state.suspended[user] ?? (shadowLocked(user) && !state.quotaLocked[user]);
async function applyLock(user) {
  const want = Boolean(isSuspended(user) || state.quotaLocked[user]);
  if (want !== shadowLocked(user)) await must("usermod", [want ? "-L" : "-U", user]);
}
/** Locks and disconnects at the limit; unlocks again when the limit is raised or the usage reset. */
async function checkQuota(user) {
  const q = state.quota[user]; const used = state.usage[user] ?? 0;
  if (q !== undefined && used >= q) {
    if (!state.quotaLocked[user]) { state.quotaLocked[user] = true; saveState(); await applyLock(user); log("quota reached", user); }
    await disconnect(user);
  } else if (state.quotaLocked[user]) {
    delete state.quotaLocked[user]; saveState(); await applyLock(user); log("quota cleared", user);
  }
}
function quotaBytes(v) {
  if (v === null || v === undefined) return null;
  if (!Number.isSafeInteger(v) || v < 1 || v > 2 ** 50) throw new Refused("invalid", "Invalid data limit");
  return v;
}

// ---- sessions ---------------------------------------------------------------------
/** One authenticated SSH connection = one "sshd: <user> [priv]" root process. */
async function sessions(only) {
  const r = await must("ps", ["-eo", "pid=,etimes=,args="]);
  const group = new Set(managed());
  const out = [];
  for (const line of r.out.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+sshd: ([a-z][a-z0-9_-]{2,31}) \[priv\]$/.exec(line);
    if (m && group.has(m[3]) && (!only || m[3] === only)) out.push({ pid: Number(m[1]), seconds: Number(m[2]), username: m[3] });
  }
  return out;
}
async function disconnect(user) {
  const list = await sessions(user);
  for (const s of list) { try { process.kill(s.pid, "SIGTERM"); } catch { /* already gone */ } }
  return list.length;
}

// ---- usage sampling ------------------------------------------------------------------
const lastSeen = new Map(); // connection -> last byte total already counted
let firstSample = true;
const SSHD_TITLE = /^sshd: ([a-z][a-z0-9_-]{2,31})(?: \[priv\]|@\S+)?$/;
function userOfPids(pids, group) {
  for (const pid of pids) {
    try {
      const m = SSHD_TITLE.exec(readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0+$/, "").trim());
      if (m && group.has(m[1])) return m[1];
    } catch { /* process gone */ }
  }
  return null;
}
/** Reads cumulative bytes of every established connection to the customer sshd and adds the growth to its user. */
async function sampleUsage() {
  const r = await run("ss", ["-tinp", "state", "established", `( sport = :${SSHD_PORT} )`]);
  if (r.code !== 0) { log("usage: ss failed"); return; }
  const group = new Set(managed()); const rows = r.out.split("\n"); const seen = new Set(); const touched = new Set();
  for (let i = 0; i < rows.length; i++) {
    const head = /^(\d+)\s+(\d+)\s+(\S+)\s+(\S+)(?:\s+(users:.*))?$/.exec(rows[i]);
    if (!head) continue;
    let info = ""; for (let j = i + 1; j < rows.length && /^\s/.test(rows[j]); j++) info += " " + rows[j];
    const acked = /bytes_acked:(\d+)/.exec(info), received = /bytes_received:(\d+)/.exec(info);
    const total = (acked ? Number(acked[1]) : 0) + (received ? Number(received[1]) : 0);
    const user = userOfPids([...(head[5] ?? "").matchAll(/pid=(\d+)/g)].map((x) => x[1]), group);
    if (!user) continue; // not authenticated yet: counted from the first sample after login
    const key = `${head[3]}|${head[4]}`; seen.add(key);
    const before = lastSeen.get(key);
    const delta = before === undefined ? (firstSample ? 0 : total) : total >= before ? total - before : total;
    lastSeen.set(key, total);
    if (delta > 0) { state.usage[user] = (state.usage[user] ?? 0) + delta; touched.add(user); }
  }
  for (const k of lastSeen.keys()) if (!seen.has(k)) lastSeen.delete(k);
  firstSample = false;
  if (touched.size) saveState();
  for (const user of group) if (state.quota[user] !== undefined || state.quotaLocked[user]) await checkQuota(user);
}

// ---- operations -------------------------------------------------------------------
const ops = {
  async ping() { return { group: GROUP }; },
  async create(p) {
    const user = username(p.username); const pw = password(p.password); const d = date(p.expiryDate); const max = limit(p.maxConnections); const quota = quotaBytes(p.quotaBytes);
    groupInfo();
    if (userExists(user)) throw new Refused("exists", "That user already exists on the server");
    await must("useradd", ["-M", "-N", "-g", GROUP, "-d", "/nonexistent", "-s", NOLOGIN, user]);
    try {
      await must("chpasswd", [], `${user}:${pw}\n`);
      await must("chage", ["-E", shadowExpiry(d), "-m", "0", "-M", "99999", "-I", "-1", user]);
      writeLimits({ ...readLimits(), [user]: max });
      forget(user); if (quota !== null) { state.quota[user] = quota; saveState(); }
    } catch (e) { await run("userdel", [user]); throw e; }
    return {};
  },
  async setPassword(p) {
    const user = mustManage(p.username); const pw = password(p.password);
    const wasLocked = /^!/.test(shadow(user)?.[1] ?? "");
    await must("chpasswd", [], `${user}:${pw}\n`);
    if (wasLocked) await must("usermod", ["-L", user]);
    return {};
  },
  async setLocked(p) {
    const user = mustManage(p.username);
    if (typeof p.locked !== "boolean") throw new Refused("invalid", "Invalid value");
    state.suspended[user] = p.locked; saveState();
    await applyLock(user);
    if (p.locked) await disconnect(user);
    return {};
  },
  async setExpiry(p) {
    const user = mustManage(p.username);
    await must("chage", ["-E", shadowExpiry(date(p.expiryDate)), user]);
    return {};
  },
  async setLimit(p) {
    const user = mustManage(p.username);
    writeLimits({ ...readLimits(), [user]: limit(p.maxConnections) });
    return {};
  },
  async delete(p) {
    const user = mustManage(p.username);
    await disconnect(user);
    await must("userdel", [user]);
    const l = readLimits(); delete l[user]; writeLimits(l); forget(user);
    return {};
  },
  async setQuota(p) {
    const user = mustManage(p.username); const q = quotaBytes(p.bytes);
    if (q === null) delete state.quota[user]; else state.quota[user] = q;
    saveState(); await checkQuota(user); return {};
  },
  async resetUsage(p) {
    const user = mustManage(p.username); state.usage[user] = 0; saveState(); await checkQuota(user); return {};
  },
  async usage() {
    return { users: managed().map((u) => ({ username: u, bytes: state.usage[u] ?? 0, quotaBytes: state.quota[u] ?? null, overQuota: Boolean(state.quotaLocked[u]) })) };
  },
  async sessions(p) { return { sessions: await sessions(p.username ? mustManage(p.username) : undefined) }; },
  async disconnect(p) { return { closed: await disconnect(mustManage(p.username)) }; },
  async list() {
    const limits = readLimits();
    return { users: managed().map((u) => {
      const s = shadow(u) ?? []; const expire = Number(s[7]);
      return { username: u, locked: isSuspended(u), usageBytes: state.usage[u] ?? 0, quotaBytes: state.quota[u] ?? null, overQuota: Boolean(state.quotaLocked[u]), expiryDate: expire > 0 ? new Date((expire - 1) * 86_400_000).toISOString().slice(0, 10) : null, maxConnections: limits[u] ?? null };
    }) };
  },
};

// ---- enforcement loop: connection limits, expiry and suspension for OPEN connections ----
async function enforce() {
  try {
    const limits = readLimits(); const today = Math.floor(Date.now() / 86_400_000);
    const bySession = new Map();
    for (const s of await sessions()) bySession.set(s.username, [...(bySession.get(s.username) ?? []), s]);
    for (const [user, list] of bySession) {
      const s = shadow(user) ?? []; const expire = Number(s[7]);
      const blocked = /^!/.test(s[1] ?? "") || (expire > 0 && today >= expire);
      const max = limits[user];
      const sorted = list.sort((a, b) => a.seconds - b.seconds);
      const excess = blocked ? sorted : max ? sorted.slice(0, Math.max(0, sorted.length - max)) : [];
      for (const v of excess) { try { process.kill(v.pid, "SIGTERM"); log(`enforce: closed a connection of ${user}`); } catch { /* gone */ } }
    }
  } catch (e) { log("enforce error:", e.message); }
}

// ---- server -----------------------------------------------------------------------
let queue = Promise.resolve();
const server = net.createServer((sock) => {
  let buf = "";
  sock.setTimeout(20000, () => sock.destroy());
  sock.on("error", () => {});
  sock.on("data", (d) => {
    buf += d;
    if (buf.length > 4096) return sock.destroy();
    if (!buf.includes("\n")) return;
    const text = buf.slice(0, buf.indexOf("\n")); buf = "";
    const result = queue.then(async () => {
      let req;
      try { req = JSON.parse(text); } catch { return { ok: false, code: "invalid", message: "Bad request" }; }
      const handler = typeof req.op === "string" && Object.hasOwn(ops, req.op) ? ops[req.op] : null;
      if (!handler) return { ok: false, code: "invalid", message: "Unknown operation" };
      try { const data = await handler(req); if (!["ping", "list", "sessions", "usage"].includes(req.op)) log("op", req.op, req.username ?? ""); return { ok: true, ...data }; }
      catch (e) { if (!(e instanceof Refused)) log("op error", req.op, e.message); return { ok: false, code: e instanceof Refused ? e.code : "failed", message: e instanceof Refused ? e.message : "Operation failed" }; }
    });
    queue = result.catch(() => {});
    result.then((r) => sock.end(JSON.stringify(r) + "\n"));
  });
});

if (process.getuid() !== 0) { console.error("gk-helper must run as root"); process.exit(1); }
groupInfo();
const sg = lines("/etc/group").find((f) => f[0] === SOCKET_GROUP);
if (!sg) { console.error(`Socket group ${SOCKET_GROUP} does not exist`); process.exit(1); }
mkdirSync(join(SOCKET, ".."), { recursive: true, mode: 0o755 });
if (existsSync(SOCKET)) unlinkSync(SOCKET);
server.listen(SOCKET, () => {
  chownSync(SOCKET, 0, Number(sg[2])); chmodSync(SOCKET, 0o660);
  log(`gk-helper listening on ${SOCKET}, managing group ${GROUP}`);
});
const timer = setInterval(enforce, ENFORCE_MS);
const usageTimer = setInterval(() => { queue = queue.then(sampleUsage).catch((e) => log("usage error:", e.message)); }, USAGE_MS);
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { clearInterval(timer); clearInterval(usageTimer); server.close(); try { unlinkSync(SOCKET); } catch { /* */ } process.exit(0); });
