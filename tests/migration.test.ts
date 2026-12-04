// Upgrading a Phase 1 database must keep every existing record.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import Database from "better-sqlite3";

test("migration 0002 upgrades a populated Phase 1 database without data loss", () => {
  const dir = mkdtempSync(join(tmpdir(), "gk-mig-"));
  const file = join(dir, "up.db");
  const migrate = () => execFileSync("node", [resolve("scripts/migrate.mjs")], { cwd: dir, env: { ...process.env, DATABASE_URL: `file:${file}` } }).toString();
  try {
    cpSync("prisma/migrations/0001_init", join(dir, "prisma/migrations/0001_init"), { recursive: true });
    migrate();
    let db = new Database(file);
    db.exec(`INSERT INTO Administrator (id,username,displayName,passwordHash,themePreference,updatedAt) VALUES (1,'a','A','h','dark','2026-01-01');
      INSERT INTO Session (tokenHash,adminId,expiresAt) VALUES ('t',1,'2030-01-01');
      INSERT INTO AppSetting VALUES ('k','v','2026-01-01');
      INSERT INTO AuditLog (action) VALUES ('auth.login');`);
    const tables = ["Administrator", "Session", "AppSetting", "AuditLog"];
    const snapshot = () => JSON.stringify(tables.map((t) => db.prepare(`SELECT * FROM ${t}`).all()));
    const before = snapshot();
    db.close();
    cpSync("prisma/migrations/0002_ssh_accounts", join(dir, "prisma/migrations/0002_ssh_accounts"), { recursive: true });
    assert.match(migrate(), /Applied 0002_ssh_accounts/);
    assert.match(migrate(), /Nothing to apply/);
    db = new Database(file);
    assert.equal(snapshot(), before);
    assert.deepEqual(db.prepare("SELECT COUNT(*) n FROM SshAccount").get(), { n: 0 });
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
