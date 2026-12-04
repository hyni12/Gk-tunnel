// End-to-end tests against a production build, using a throwaway database.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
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
const baseEnv = { ...process.env, DATABASE_URL: `file:${dbFile}`, APP_ORIGIN: BASE, COOKIE_SECURE: "false", TRUST_PROXY: "true", BACKUP_DIR: join(dir, "backups") };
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
const ROUTES = ["/", "/accounts", "/bandwidth", "/notifications", "/monitoring", "/cloudfront", "/settings"];

node(["scripts/migrate.mjs"]);
let server = await startServer(PORT, baseEnv);
const browser = await chromium.launch();
const problems = [];
async function newPage(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
  const page = await context.newPage();
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/status of (400|401|429)/.test(m.text())) problems.push(m.text()); });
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
    for (const route of ROUTES) for (const cookie of [undefined, "gk_session=forged"]) {
      const r = await get(route, cookie);
      assert.ok([303, 307].includes(r.status), `${route} ${r.status}`);
      assert.match(r.headers.get("location"), /\/login$/);
    }
  });
  await test("forged cookie with RSC and prefetch headers leaks no dashboard content", async () => {
    for (const route of ROUTES) {
      const r = await fetch(BASE + route, { redirect: "manual", headers: { Cookie: "gk_session=forged", RSC: "1", "Next-Router-Prefetch": "1" } });
      assert.doesNotMatch(await r.text(), /Recent activity|Administrator profile|planned for a future/, route);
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
  await test("overview shows 10 cards, all 'Not available', with no invented numbers", async () => {
    const cards = page.getByTestId("stat-card");
    assert.equal(await cards.count(), 10);
    for (const text of await cards.allInnerTexts()) { assert.match(text, /Not available/); assert.doesNotMatch(text, /\d/); }
    await page.getByText("Recent activity").waitFor(); await page.getByText("System notifications").waitFor();
  });
  await test("future modules show a planned placeholder with no controls", async () => {
    for (const route of ROUTES.slice(1, 6)) {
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
      if (shots && width === 1440) { await p.goto(BASE); await pickTheme(p, "Light"); await p.screenshot({ path: join(shots, "overview-light.png") }); }
      await p.context().close();
    }
  });
  await test("no browser errors or CSP violations", () => assert.deepEqual(problems, []));
  await test("backup is created with owner-only permissions", () => {
    node(["scripts/backup.mjs"]);
    const [file] = readdirSync(join(dir, "backups"));
    assert.equal(statSync(join(dir, "backups", file)).mode & 0o777, 0o600);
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
  await browser.close(); server.child.kill(); rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
