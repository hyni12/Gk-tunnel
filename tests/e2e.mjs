// End-to-end tests against a production build, using a throwaway database.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtempSync, readdirSync, rmSync, statSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const dir = mkdtempSync(join(tmpdir(), "gk-e2e-"));
const dbFile = join(dir, "test.db");
const PORT = 3111;
const BASE = `http://localhost:${PORT}`;
const PASSWORD = "e2e-initial-passphrase";
const NEW_PASSWORD = "e2e-changed-passphrase";
if (process.getuid?.() !== 0) { console.log("These tests create real Linux users and must run as root (use a disposable machine)."); process.exit(2); }
const GROUP = "gkt-e2e";
const helperEnv = { GK_HELPER_SOCKET: join(dir, "helper.sock"), GK_GROUP: GROUP, GK_SOCKET_GROUP: "root", GK_STATE_DIR: join(dir, "state"), GK_NOLOGIN: "/usr/sbin/nologin", GK_ENFORCE_MS: "1000" };
const baseEnv = { ...process.env, ...helperEnv, SSH_PROVIDER: "helper", DATABASE_URL: `file:${dbFile}`, APP_ORIGIN: BASE, COOKIE_SECURE: "false", TRUST_PROXY: "true", BACKUP_DIR: join(dir, "backups") };
const shots = process.env.SHOTS_DIR;
if (shots) mkdirSync(shots, { recursive: true });

const node = (args, input, env = baseEnv) => execFileSync("node", args, { env, input, stdio: "pipe" }).toString();
const admin = (mode, input) => node(["--import", "tsx", "scripts/admin.ts", mode], input);

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`PASS ${name}`); }
  catch (error) { failed++; console.log(`FAIL ${name}\n     ${error.message.split("\n").slice(0, 6).join("\n     ")}`); }
}

async function startServer(port, env) {
  const child = spawn("node", ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], { env, stdio: "pipe" });
  let log = "";
  child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`http://localhost:${port}/api/health`)).ok) return { child, log: () => log }; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill(); throw new Error(`Server did not start:\n${log}`);
}

const call = (path, { method = "POST", body = {}, cookie, origin = BASE, ip = "10.0.0.1", base = BASE, type = "application/json" } = {}) =>
  fetch(base + path, { method, redirect: "manual", body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "Content-Type": type, "X-Real-IP": ip, ...(origin && { Origin: origin }), ...(cookie && { Cookie: cookie }) } });
const login = (password, opts = {}) => call("/api/auth/login", { body: { username: "tester", password }, ...opts });
const get = (path, cookie) => fetch(BASE + path, { redirect: "manual", headers: cookie ? { Cookie: cookie } : {} });
const ROUTES = ["/", "/accounts", "/sessions", "/sync", "/bandwidth", "/notifications", "/monitoring", "/cloudfront", "/settings"];
const ACCOUNT_ROUTES = ["/accounts/new", "/accounts/1"];

node(["scripts/migrate.mjs"]);
execFileSync("groupadd", [GROUP]);
const helper = spawn("node", ["helper/gk-helper.mjs"], { env: { ...process.env, ...helperEnv }, stdio: "pipe" });
let helperLog = ""; helper.stdout.on("data", (d) => (helperLog += d)); helper.stderr.on("data", (d) => (helperLog += d));
for (let i = 0; i < 50 && !(await import("node:fs")).existsSync(helperEnv.GK_HELPER_SOCKET); i++) await new Promise((r) => setTimeout(r, 100));
let server = await startServer(PORT, baseEnv);
const browser = await chromium.launch();
const problems = [];
async function newPage(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
  const page = await context.newPage();
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/status of (400|401|409|429)/.test(m.text())) problems.push(m.text()); });
  return page;
}
async function signIn(page, password = PASSWORD) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Username").fill("tester");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("heading", { name: "Overview" }).waitFor();
}
const isDark = (page) => page.evaluate(() => document.documentElement.classList.contains("dark"));
const savedTheme = () => { const d = new Database(dbFile, { readonly: true }); const r = d.prepare("SELECT themePreference t FROM Administrator").get().t; d.close(); return r; };
async function pickTheme(page, name) {
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/settings/theme") && r.ok());
  await page.getByRole("button", { name: `${name} theme` }).first().click();
  await saved;
}

const lines = (f) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => l.split(":"));
const managedNames = () => { const gid = lines("/etc/group").find((g) => g[0] === GROUP)?.[2]; return lines("/etc/passwd").filter((p) => p[3] === gid).map((p) => p[0]).sort(); };
function realUser(name) {
  if (!managedNames().includes(name)) return undefined;
  const sh = lines("/etc/shadow").find((l) => l[0] === name);
  let max = null; try { max = JSON.parse(readFileSync(join(helperEnv.GK_STATE_DIR, "limits.json"), "utf8"))[name] ?? null; } catch {}
  let st = {}; try { st = JSON.parse(readFileSync(join(helperEnv.GK_STATE_DIR, "state.json"), "utf8")); } catch {}
  return { passwordHash: sh[1], locked: sh[1].startsWith("!") ? 1 : 0, expiresAt: new Date((Number(sh[7]) - 1) * 86_400_000).toISOString(), maxConnections: max, quotaBytes: st.quota?.[name] ?? null, usageBytes: st.usage?.[name] ?? 0 };
}
const query = (sql, ...args) => { const d = new Database(dbFile, { readonly: true }); const r = d.prepare(sql).all(...args); d.close(); return r; };
const dayFromNow = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const ACCOUNT_PASSWORD = "Real-account-pass-1";
const RESET_PASSWORD = "Real-account-pass-2";
let keptId;

async function accountTests(page) {
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const api = (method, path, body, opts = {}) => method === "GET"
    ? get(path, opts.cookie ?? cookie)
    : call(path, { method, body, cookie, ...opts });
  const valid = (over = {}) => ({ username: "alice", password: ACCOUNT_PASSWORD, expiryDate: dayFromNow(30), bandwidthLimitGb: 50, maxConnections: 2, description: "first", ...over });
  const record = (name) => query("SELECT * FROM SshAccount WHERE username = ?", name)[0];
  const server_ = (name) => realUser(name);
  const audits = (action) => query("SELECT detail FROM AuditLog WHERE action = ?", action).map((r) => r.detail);
  const visible = (name) => page.getByRole("button", { name, exact: true }).filter({ visible: true });

  await test("accounts: every endpoint requires authentication and a matching origin", async () => {
    const endpoints = [["POST", "", valid()], ["PUT", "/1", {}], ["DELETE", "/1", {}], ["POST", "/1/suspend", {}], ["POST", "/1/reactivate", {}], ["PUT", "/1/password", {}], ["PUT", "/1/expiry", {}]];
    for (const [method, path, body] of endpoints) {
      for (const c of [null, "gk_session=forged"]) assert.equal((await call(`/api/accounts${path}`, { method, body, cookie: c })).status, 401, path);
      assert.equal((await api(method, `/api/accounts${path}`, body, { origin: "https://evil.example" })).status, 403, path);
    }
    for (const path of ["/api/accounts", "/api/accounts/1"]) assert.equal((await get(path)).status, 401);
    assert.equal(query("SELECT * FROM SshAccount").length, 0);
  });
  await test("accounts: create through the form", async () => {
    await page.goto(`${BASE}/accounts`); await page.getByText("No SSH accounts yet.").waitFor();
    await page.getByRole("link", { name: "New account" }).click();
    await page.waitForURL(`${BASE}/accounts/new`);
    await page.getByLabel("Username", { exact: true }).fill("alice");
    await page.getByLabel("Password", { exact: true }).fill(ACCOUNT_PASSWORD);
    await page.getByLabel("Expiry date").fill(dayFromNow(30));
    await page.getByLabel("Bandwidth allowance (GB)").fill("50");
    await page.getByLabel("Maximum simultaneous connections").fill("2");
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForURL(`${BASE}/accounts`);
    await page.getByRole("link", { name: "alice", exact: true }).filter({ visible: true }).waitFor();
    assert.equal(record("alice").bandwidthLimitMb, 51200);
    assert.match(server_("alice").passwordHash, /^\$(6|y|5)\$/); assert.equal(execFileSync("getent", ["passwd", "alice"]).toString().includes("/usr/sbin/nologin"), true);
    assert.deepEqual(audits("account.created"), ["alice"]);
  });
  await test("accounts: duplicates are rejected, including parallel requests", async () => {
    const r = await api("POST", "/api/accounts", valid());
    assert.equal(r.status, 409); assert.match((await r.json()).error, /already exists/);
    const statuses = (await Promise.all([1, 2, 3].map(() => api("POST", "/api/accounts", valid({ username: "bob_1", bandwidthLimitGb: null }))))).map((x) => x.status).sort();
    assert.deepEqual(statuses, [201, 409, 409]);
  });
  await test("accounts: invalid input is rejected and nothing is written", async () => {
    const bad = [{ username: "root" }, { username: "Alice2" }, { username: "1abc" }, { username: "ab" }, { username: "a;rm -rf /" }, { username: "systemd-x" },
      { password: "short" }, { password: "line\nroot:owned-password" }, { username: "samesamesame", password: "samesamesame" },
      { expiryDate: "2020-01-01" }, { expiryDate: "2027-02-30" }, { expiryDate: "9999-01-01" },
      { bandwidthLimitGb: -1 }, { bandwidthLimitGb: "50" }, { maxConnections: 0 }, { maxConnections: 1.5 }, { maxConnections: 101 },
      { description: "x".repeat(501) }, { suspended: false }];
    const before = managedNames().length;
    for (const over of bad) assert.equal((await api("POST", "/api/accounts", valid({ username: "carol", ...over }))).status, 400, JSON.stringify(over).slice(0, 60));
    assert.equal(managedNames().length, before);
    for (const id of ["999", "abc", "-1"]) assert.equal((await api("POST", `/api/accounts/${id}/suspend`, {})).status, 404, id);
  });
  await test("accounts: API responses and audit log contain no passwords or hashes", async () => {
    const id = record("alice").id;
    for (const path of ["/api/accounts", `/api/accounts/${id}`]) {
      const text = await (await api("GET", path)).text();
      assert.doesNotMatch(text, /password"|passwordHash|scrypt\$|Real-account/);
      assert.match(text, /"bandwidthUsedBytes":0/);
    }
    assert.doesNotMatch(JSON.stringify(query("SELECT * FROM AuditLog")), /Real-account|scrypt\$/);
  });
  await test("accounts: data limit is applied on the server at creation; usage and connections are measured", async () => {
    keptId = record("alice").id;
    assert.equal(server_("alice").quotaBytes, 50 * 1024 * 1024 * 1024, "50 GB limit must reach the server");
    await page.goto(`${BASE}/accounts/${keptId}`);
    assert.match(await page.locator("dl > div", { hasText: "Current usage" }).innerText(), /0 B/);
    assert.match(await page.locator("dl > div", { hasText: "Current connections" }).innerText(), /\n0$/); // measured on the server
    assert.equal(await page.getByText(/Simulation mode/i).count(), 0);
  });
  await test("accounts: suspend and reactivate", async () => {
    await page.goto(`${BASE}/accounts`);
    await visible("Suspend alice").click(); await visible("Reactivate alice").waitFor();
    assert.equal(record("alice").suspended, 1); assert.equal(server_("alice").locked, 1);
    assert.equal((await api("POST", `/api/accounts/${keptId}/suspend`, {})).status, 409);
    await visible("Reactivate alice").click(); await visible("Suspend alice").waitFor();
    assert.equal(record("alice").suspended, 0); assert.equal(server_("alice").locked, 0);
    assert.deepEqual(audits("account.suspended"), ["alice"]); assert.deepEqual(audits("account.reactivated"), ["alice"]);
  });
  await test("accounts: password reset changes the stored hash", async () => {
    const before = server_("alice").passwordHash;
    await page.goto(`${BASE}/accounts/${keptId}`);
    await page.getByLabel("New password").fill(RESET_PASSWORD);
    await page.getByRole("button", { name: "Reset password" }).click();
    await page.getByText("Password reset. Copy it").waitFor();
    assert.notEqual(server_("alice").passwordHash, before);
    assert.deepEqual(audits("account.password_reset"), ["alice"]);
  });
  await test("accounts: expiry can only be extended", async () => {
    for (const expiryDate of [dayFromNow(30), dayFromNow(5)]) assert.equal((await api("PUT", `/api/accounts/${keptId}/expiry`, { expiryDate })).status, 400);
    await page.getByLabel("New expiry date").fill(dayFromNow(90));
    await page.getByRole("button", { name: "Extend expiry" }).click();
    await page.getByText("Expiry extended.").waitFor();
    for (const row of [record("alice"), server_("alice")]) assert.ok(row.expiresAt.startsWith(dayFromNow(90)));
    assert.deepEqual(audits("account.expiry_extended"), ["alice"]);
  });
  await test("accounts: allowance, connection limit and notes can be changed", async () => {
    await page.getByLabel("Unlimited").check();
    await page.getByLabel("Maximum simultaneous connections").fill("7");
    await page.getByLabel("Notes (optional)").fill("updated note");
    await page.getByRole("button", { name: "Save settings" }).click();
    await page.getByText("Settings saved.").waitFor();
    assert.equal(record("alice").bandwidthLimitMb, null); assert.equal(record("alice").description, "updated note");
    assert.equal(server_("alice").quotaBytes, null, "unlimited must remove the server limit");
    assert.equal(server_("alice").maxConnections, 7); assert.deepEqual(audits("account.limits_updated"), ["alice"]);
  });
  await test("accounts: a data limit change reaches the server, and usage can be reset (audited)", async () => {
    await page.getByLabel("Unlimited").uncheck(); await page.getByLabel("Bandwidth allowance (GB)").fill("0.1");
    await page.getByRole("button", { name: "Save settings" }).click(); await page.getByText("Settings saved.").waitFor();
    assert.equal(server_("alice").quotaBytes, 102 * 1024 * 1024); assert.equal(record("alice").bandwidthLimitMb, 102);
    assert.equal((await api("POST", `/api/accounts/${keptId}/usage`, {}, { origin: "https://evil.example" })).status, 403);
    assert.equal((await call(`/api/accounts/${keptId}/usage`, { method: "POST", body: {}, cookie: null })).status, 401);
    assert.equal((await api("POST", `/api/accounts/${keptId}/usage`, {})).status, 200);
    assert.deepEqual(audits("account.usage_reset"), ["alice"]); assert.equal(server_("alice").usageBytes, 0);
    assert.equal((await api("POST", "/api/accounts/9999/usage", {})).status, 404);
  });
  await test("accounts: search and status filters, including an expired account", async () => {
    for (const username of ["dave", "erin"]) assert.equal((await api("POST", "/api/accounts", valid({ username }))).status, 201);
    const d = new Database(dbFile); d.prepare("UPDATE SshAccount SET expiresAt = ? WHERE username = 'dave'").run("2020-01-01T23:59:59.999+00:00"); d.close();
    await api("POST", `/api/accounts/${record("erin").id}/suspend`, {});
    const names = async (qs) => (await (await api("GET", `/api/accounts${qs}`)).json()).accounts.map((a) => a.username);
    assert.deepEqual(await names(""), ["alice", "bob_1", "dave", "erin"]);
    assert.deepEqual(await names("?status=active"), ["alice", "bob_1"]);
    assert.deepEqual(await names("?status=expired"), ["dave"]);
    assert.deepEqual(await names("?status=suspended"), ["erin"]);
    assert.deepEqual(await names("?q=LIC"), ["alice"]);
    assert.deepEqual(await names("?q=_"), ["bob_1"]);
    assert.deepEqual(await names("?q=%25"), []);
    assert.equal((await api("GET", "/api/accounts?status=bogus")).status, 400);
    await page.goto(`${BASE}/accounts`);
    await page.getByRole("searchbox").fill("dav"); await page.getByRole("button", { name: "Search" }).click();
    await page.waitForURL(/q=dav/);
    await page.getByRole("link", { name: "dave", exact: true }).filter({ visible: true }).waitFor();
    assert.equal(await page.getByRole("link", { name: "alice", exact: true }).count(), 0);
    await page.getByRole("navigation", { name: "Filter by status" }).getByRole("link", { name: "active" }).click();
    await page.getByText("No accounts match.").waitFor();
  });
  await test("accounts: deletion needs the exact username and removes both records", async () => {
    const id = record("erin").id;
    assert.equal((await api("DELETE", `/api/accounts/${id}`, { confirmUsername: "alice" })).status, 400);
    assert.equal((await api("DELETE", `/api/accounts/${id}`, {})).status, 400);
    assert.ok(record("erin"));
    await page.goto(`${BASE}/accounts/${id}`);
    await visible("Delete erin").click();
    const confirm = page.getByRole("button", { name: "Delete account" });
    assert.equal(await confirm.isDisabled(), true);
    await page.getByLabel(/to confirm/).filter({ visible: true }).fill("erin");
    await confirm.click(); await page.waitForURL(`${BASE}/accounts`);
    assert.equal(record("erin"), undefined); assert.equal(server_("erin"), undefined);
    assert.deepEqual(audits("account.deleted"), ["erin"]);
  });
  await test("accounts: a failed server step changes nothing and is audited", async () => {
    execFileSync("userdel", ["bob_1"]);
    assert.equal((await api("POST", `/api/accounts/${record("bob_1").id}/suspend`, {})).status, 409);
    assert.equal(record("bob_1").suspended, 0); assert.deepEqual(audits("account.operation_failed"), ["bob_1"]);
  });
  const orphanName = "orphan_x";
  await test("connections and sync: endpoints require authentication and a matching origin", async () => {
    for (const path of ["/api/sessions", "/api/sync"]) {
      assert.equal((await get(path)).status, 401, path);
      assert.equal((await call(path, { method: "POST", body: { username: "alice", action: "push" }, cookie: "gk_session=forged" })).status, 401, path);
      assert.equal((await api("POST", path, { username: "alice", action: "push" }, { origin: "https://evil.example" })).status, 403, path);
    }
  });
  await test("sync: an account whose server user is gone is reported, and a server user the dashboard does not know is reported", async () => {
    execFileSync("useradd", ["-M", "-N", "-g", GROUP, "-d", "/nonexistent", "-s", "/usr/sbin/nologin", orphanName]);
    const report = (await (await api("GET", "/api/sync")).json()).report;
    assert.ok(report.missingOnServer.includes("bob_1"), JSON.stringify(report)); assert.ok(report.notInDashboard.includes(orphanName), JSON.stringify(report));
  });
  await test("sync: changed expiry on the server is detected and 'push' puts the dashboard settings back", async () => {
    execFileSync("chage", ["-E", "2031-01-01", "alice"]);
    const drifted = (await (await api("GET", "/api/sync")).json()).report.drift.find((d) => d.username === "alice");
    assert.ok(drifted && drifted.problems.some((p) => /Expiry differs/.test(p)), JSON.stringify(drifted));
    assert.equal((await api("POST", "/api/sync", { username: "alice", action: "push" })).status, 200);
    assert.ok(!(await (await api("GET", "/api/sync")).json()).report.drift.some((d) => d.username === "alice"));
    assert.deepEqual(audits("sync.repaired").filter((d) => d.startsWith("push")), ["push: alice"]);
  });
  await test("sync: removing an unknown server user works, but never a recorded account or a user outside the managed group", async () => {
    assert.equal((await api("POST", "/api/sync", { username: "alice", action: "remove-from-server" })).status, 409);
    assert.ok(server_("alice"));
    assert.ok((await api("POST", "/api/sync", { username: "nobody", action: "remove-from-server" })).status >= 400);
    assert.ok(lines("/etc/passwd").some((p) => p[0] === "nobody"));
    assert.equal((await api("POST", "/api/sync", { username: orphanName, action: "remove-from-server" })).status, 200);
    assert.ok(!lines("/etc/passwd").some((p) => p[0] === orphanName));
  });
  await test("sync: 'forget' removes the record of a missing account, and refuses when the account exists on the server", async () => {
    assert.equal((await api("POST", "/api/sync", { username: "alice", action: "forget" })).status, 409);
    assert.ok(record("alice"));
    assert.equal((await api("POST", "/api/sync", { username: "bob_1", action: "forget" })).status, 200);
    assert.equal(record("bob_1"), undefined);
  });
  await test("sync: invalid input is rejected", async () => {
    for (const body of [{ username: "../etc", action: "push" }, { username: "alice", action: "format-disk" }, { username: "alice", action: "push", extra: 1 }]) assert.equal((await api("POST", "/api/sync", body)).status, 400);
  });
  await test("connections: nobody connected is a measured zero; disconnect works, is audited, and refuses unmanaged users", async () => {
    assert.deepEqual((await (await api("GET", "/api/sessions")).json()).sessions, []);
    const r = await api("POST", "/api/sessions", { username: "alice" }); assert.equal(r.status, 200); assert.equal((await r.json()).closed, 0);
    assert.deepEqual(audits("session.disconnected"), ["alice (0)"]);
    assert.equal((await api("POST", "/api/sessions", { username: "Not Valid" })).status, 400);
    assert.ok((await api("POST", "/api/sessions", { username: "root" })).status >= 400);
  });
  await test("connections and sync pages load and say what they measured", async () => {
    await page.goto(BASE + "/sessions"); await page.getByTestId("no-sessions").waitFor();
    await page.goto(BASE + "/sync"); await page.getByTestId("sync-summary").waitFor();
  });
}

try {
  await test("login page explains setup when no administrator exists", async () => {
    assert.match(await (await get("/login")).text(), /admin:init/);
  });
  await test("setup rejects a short password", () => assert.throws(() => admin("init", "tester\nTester\nshort\nshort\n"), /Command failed/));
  await test("setup creates the administrator without echoing the password", () => {
    const out = admin("init", `tester\nTest Admin\n${PASSWORD}\n${PASSWORD}\n`);
    assert.match(out, /Administrator created/); assert.ok(!out.includes(PASSWORD));
  });
  await test("a second administrator is refused by the script and the database", () => {
    assert.throws(() => admin("init", "other\nOther\nanother-long-password\nanother-long-password\n"));
    const d = new Database(dbFile);
    assert.throws(() => d.prepare("INSERT INTO Administrator (id,username,displayName,passwordHash,updatedAt) VALUES (2,'x','x','x',0)").run(), /CHECK/);
    assert.ok(d.prepare("SELECT passwordHash h FROM Administrator").get().h.startsWith("scrypt$"));
    d.close();
  });
  await test("every dashboard route redirects when signed out, including with a forged cookie", async () => {
    for (const route of [...ROUTES, ...ACCOUNT_ROUTES]) for (const cookie of [undefined, "gk_session=forged"]) {
      const r = await get(route, cookie);
      assert.ok([303, 307].includes(r.status), `${route} ${r.status}`);
      assert.match(r.headers.get("location"), /\/login$/);
    }
  });
  await test("forged cookie with RSC and prefetch headers leaks no dashboard content", async () => {
    for (const route of [...ROUTES, ...ACCOUNT_ROUTES]) {
      const r = await fetch(BASE + route, { redirect: "manual", headers: { Cookie: "gk_session=forged", RSC: "1", "Next-Router-Prefetch": "1" } });
      assert.doesNotMatch(await r.text(), /Recent activity|Administrator profile|planned for a future|Simulation mode/, route);
    }
  });
  await test("protected APIs reject unauthenticated requests", async () => {
    assert.equal((await call("/api/auth/logout")).status, 401);
    for (const [path, body] of [["theme", { theme: "dark" }], ["profile", { displayName: "x" }], ["password", {}]])
      assert.equal((await call(`/api/settings/${path}`, { method: "PUT", body })).status, 401, path);
  });
  await test("login rejects foreign or missing origin, wrong content type and bad input", async () => {
    assert.equal((await login(PASSWORD, { origin: "https://evil.example" })).status, 403);
    assert.equal((await login(PASSWORD, { origin: null })).status, 403);
    assert.equal((await login(PASSWORD, { type: "text/plain" })).status, 415);
    assert.equal((await call("/api/auth/login", { body: "{" })).status, 400);
    assert.equal((await call("/api/auth/login", { body: { username: "tester" } })).status, 400);
    assert.equal((await call("/api/auth/login", { body: "x".repeat(5000) })).status, 413);
  });
  await test("wrong password and unknown user get the same answer", async () => {
    const a = await login("wrong-password-here", { ip: "10.0.0.2" });
    const b = await call("/api/auth/login", { body: { username: "nobody", password: "wrong-password-here" }, ip: "10.0.0.2" });
    assert.equal(a.status, 401); assert.equal(b.status, 401); assert.deepEqual(await a.json(), await b.json());
  });
  await test("rate limit: 12 parallel guesses allow only 5, then correct password is blocked too", async () => {
    const statuses = (await Promise.all(Array.from({ length: 12 }, () => login("wrong-password-here", { ip: "10.9.9.9" })))).map((r) => r.status);
    assert.equal(statuses.filter((s) => s === 401).length, 5, statuses.join());
    assert.equal(statuses.filter((s) => s === 429).length, 7, statuses.join());
    assert.equal((await login(PASSWORD, { ip: "10.9.9.9" })).status, 429);
    const d = new Database(dbFile, { readonly: true });
    assert.equal(d.prepare("SELECT COUNT(*) n FROM AuditLog WHERE action = 'auth.rate_limited'").get().n <= 2, true); d.close();
    assert.equal((await login(PASSWORD, { ip: "10.0.0.3" })).status, 200);
  });
  await test("session cookie is HttpOnly and SameSite=Strict; only a hash is stored", async () => {
    const header = (await login(PASSWORD, { ip: "10.0.0.4" })).headers.get("set-cookie");
    assert.match(header, /HttpOnly/i); assert.match(header, /SameSite=strict/i);
    const token = header.match(/gk_session=([^;]+)/)[1];
    const d = new Database(dbFile, { readonly: true });
    assert.equal(d.prepare("SELECT COUNT(*) n FROM Session WHERE tokenHash = ?").get(token).n, 0); d.close();
    assert.equal((await get("/", `gk_session=${token}`)).status, 200);
  });
  await test("security headers are present", async () => {
    const h = (await get("/login")).headers;
    assert.match(h.get("content-security-policy"), /script-src 'self' 'nonce-/);
    assert.equal(h.get("x-frame-options"), "DENY"); assert.equal(h.get("x-content-type-options"), "nosniff");
    assert.equal(h.get("x-powered-by"), null);
  });
  await test("expired and idle sessions are rejected", async () => {
    for (const column of ["expiresAt", "lastSeenAt"]) {
      const cookie = (await login(PASSWORD, { ip: "10.0.0.5" })).headers.get("set-cookie").split(";")[0];
      const d = new Database(dbFile); d.prepare(`UPDATE Session SET ${column} = ?`).run("2000-01-01T00:00:00.000+00:00"); d.close();
      assert.equal((await get("/", cookie)).status, 307, column);
    }
  });

  const page = await newPage({ colorScheme: "light" });
  await test("browser sign-in works", () => signIn(page));
  await test("overview: record counts are real zeros; unmeasured statistics stay 'Not available'", async () => {
    const cards = page.getByTestId("stat-card");
    assert.equal(await cards.count(), 11);
    const texts = await cards.allInnerTexts();
    const counted = texts.filter((t) => /Total SSH accounts|Active accounts|Expired or suspended/.test(t));
    assert.equal(counted.length, 3);
    for (const t of counted) { assert.match(t, /\n0\n/); assert.doesNotMatch(t, /Not available/); }
    // Bandwidth and CloudFront are not measured anywhere yet: they must stay unavailable, never a made-up number.
    for (const t of texts.filter((t) => /Remaining bandwidth|CloudFront/.test(t))) { assert.match(t, /Not available/); assert.doesNotMatch(t, /\d/); }
    // Live figures read from the machine must show a number and no 'Not available'.
    for (const t of texts.filter((t) => /CPU usage|RAM usage|Disk usage|uptime|connected users|Total bandwidth/.test(t))) { assert.doesNotMatch(t, /Not available/); assert.match(t, /\d/); }
    assert.equal(await page.getByTestId("service-card").count(), 5);
  });
  await test("future modules show a planned placeholder with no controls", async () => {
    for (const route of ROUTES.slice(4, 8)) {
      await page.goto(BASE + route);
      await page.getByText("planned for a future development phase").waitFor();
      assert.equal(await page.locator("main button, main input, main form").count(), 0, route);
    }
  });
  await test("theme: dark persists across reload", async () => {
    await page.goto(BASE); await pickTheme(page, "Dark");
    assert.equal(await isDark(page), true); await page.reload(); assert.equal(await isDark(page), true);
    assert.equal(savedTheme(), "dark");
  });
  await test("theme: saved preference applies in a fresh browser", async () => {
    const other = await newPage({ colorScheme: "light" });
    await signIn(other);
    await other.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await other.context().close();
  });
  await test("theme: light and system modes work, system follows the OS", async () => {
    await page.emulateMedia({ colorScheme: "dark" });
    await pickTheme(page, "Light"); assert.equal(await isDark(page), false);
    await pickTheme(page, "System"); assert.equal(await isDark(page), true);
    await page.emulateMedia({ colorScheme: "light" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("dark"));
    await page.reload(); assert.equal(await isDark(page), false); assert.equal(savedTheme(), "system");
  });
  await test("profile update is saved and shown", async () => {
    await page.goto(`${BASE}/settings`);
    await page.getByLabel("Display name").fill("Renamed Admin");
    await page.getByRole("button", { name: "Save profile" }).click();
    await page.getByText("Profile saved.").waitFor();
    await page.getByText("Signed in as Renamed Admin").waitFor();
  });
  await test("password change validates, rotates the session and signs out other sessions", async () => {
    const other = (await login(PASSWORD, { ip: "10.0.0.6" })).headers.get("set-cookie").split(";")[0];
    const fill = async (current, next, confirm) => {
      await page.getByLabel("Current password").fill(current);
      await page.getByLabel(/^New password/).fill(next);
      await page.getByLabel("Confirm new password").fill(confirm);
      await page.getByRole("button", { name: "Change password" }).click();
    };
    await fill("not-the-current-one", NEW_PASSWORD, NEW_PASSWORD); await page.getByText("Current password is incorrect").waitFor();
    await fill(PASSWORD, NEW_PASSWORD, NEW_PASSWORD + "x"); await page.getByText("New passwords do not match").waitFor();
    await fill(PASSWORD, NEW_PASSWORD, NEW_PASSWORD); await page.getByText("Password changed.").waitFor();
    assert.equal((await get("/", other)).status, 307);
    await page.reload(); await page.getByRole("heading", { name: "Settings" }).waitFor();
    assert.equal((await login(PASSWORD, { ip: "10.0.0.7" })).status, 401);
    assert.equal((await login(NEW_PASSWORD, { ip: "10.0.0.7" })).status, 200);
  });
  await accountTests(page);
  await test("logout ends the session and the old cookie cannot be replayed", async () => {
    const [c] = await page.context().cookies();
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL(`${BASE}/login`);
    await page.goto(`${BASE}/settings`); assert.equal(page.url(), `${BASE}/login`);
    assert.equal((await get("/", `${c.name}=${c.value}`)).status, 307);
  });
  await test("responsive: no horizontal overflow at 360, 768 and 1440; mobile menu navigates", async () => {
    for (const [width, height] of [[360, 780], [768, 1024], [1440, 900]]) {
      const p = await newPage({ viewport: { width, height }, colorScheme: "dark" });
      const noOverflow = async (label) => assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, true, `${label} @${width}`);
      await p.goto(`${BASE}/login`); await noOverflow("login");
      if (shots) await p.waitForTimeout(400);
      if (shots) await p.screenshot({ path: join(shots, `login-${width}.png`) });
      await signIn(p, NEW_PASSWORD);
      for (const route of ROUTES) {
        await p.goto(BASE + route); await p.locator("h1").waitFor(); await noOverflow(route);
        if (shots) await p.waitForTimeout(400);
        if (shots && (route === "/" || route === "/settings")) await p.screenshot({ path: join(shots, `${route === "/" ? "overview" : "settings"}-${width}.png`) });
      }
      const sidebar = await p.locator("aside").isVisible();
      assert.equal(sidebar, width >= 1024);
      if (!sidebar) {
        await p.getByRole("button", { name: "Open menu" }).click();
        if (shots) await p.waitForTimeout(400);
      if (shots) await p.screenshot({ path: join(shots, `menu-${width}.png`) });
        await p.locator("dialog").getByRole("link", { name: /Bandwidth/ }).click();
        await p.waitForURL(`${BASE}/bandwidth`); await p.locator("dialog").waitFor({ state: "hidden" });
      }
      for (const route of ["/accounts/new", `/accounts/${keptId}`]) {
        await p.goto(BASE + route); await p.locator("h1").waitFor(); await noOverflow(route);
      }
      if (shots) for (const [route, name] of [["/accounts", "accounts"], [`/accounts/${keptId}`, "detail"], ["/accounts/new", "new"]]) {
        await p.goto(BASE + route); await p.locator("h1").waitFor(); await p.waitForTimeout(400);
        await p.screenshot({ path: join(shots, `${name}-${width}.png`) });
      }
      if (shots && width === 1440) { await p.goto(BASE); await pickTheme(p, "Light"); await p.screenshot({ path: join(shots, "overview-light.png") }); }
      await p.context().close();
    }
  });
  await test("no browser errors or CSP violations", () => assert.deepEqual(problems, []));
  await test("backup is created with owner-only permissions", () => {
    node(["scripts/backup.mjs"]);
    const [file] = readdirSync(join(dir, "backups"));
    assert.equal(statSync(join(dir, "backups", file)).mode & 0o777, 0o600);
    for (let i = 0; i < 3; i++) node(["scripts/backup.mjs"], undefined, { ...baseEnv, BACKUP_KEEP: "2" });
    const kept = readdirSync(join(dir, "backups"));
    assert.equal(kept.length, 2, kept.join());
    assert.ok(kept.every((f) => f.endsWith(".db")), kept.join());
  });
  await test("console password reset signs out sessions and clears lockouts", () => {
    admin("reset", `${PASSWORD}\n${PASSWORD}\n`);
    const d = new Database(dbFile, { readonly: true });
    assert.equal(d.prepare("SELECT COUNT(*) n FROM Session").get().n, 0);
    assert.equal(d.prepare("SELECT COUNT(*) n FROM LoginAttempt").get().n, 0); d.close();
  });
  await test("production defaults: __Host- Secure cookie, and writes refused without APP_ORIGIN", async () => {
    server.child.kill();
    const env = { ...baseEnv, APP_ORIGIN: BASE };
    delete env.COOKIE_SECURE;
    // Empty values stop a local .env file from filling these in.
    env.COOKIE_SECURE = "";
    server = await startServer(PORT, env);
    const header = (await login(PASSWORD)).headers.get("set-cookie");
    assert.match(header, /^__Host-gk_session=/); assert.match(header, /; Secure/i);
    server.child.kill(); await new Promise((r) => setTimeout(r, 500));
    server = await startServer(PORT, { ...env, APP_ORIGIN: "" });
    assert.equal((await login(PASSWORD)).status, 403);
  });
} finally {
  await browser.close(); server.child.kill(); helper.kill();
  for (const u of managedNames()) { try { execFileSync("userdel", [u]); } catch {} }
  try { execFileSync("groupdel", [GROUP]); } catch {}
  rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
