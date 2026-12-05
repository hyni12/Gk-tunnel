// Consistent online copy of the SQLite database (safe while the app is running).
import { chmodSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import { databasePath } from "./db-path.mjs";

process.umask(0o077);
const dir = resolve(process.env.BACKUP_DIR || "backups");
mkdirSync(dir, { recursive: true, mode: 0o700 });
const target = join(dir, `gk-tunnel-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);

const db = new Database(databasePath(), { fileMustExist: true });
await db.backup(target);
db.close();
chmodSync(target, 0o600);
// Switch the copy out of WAL mode so each backup is one self-contained file.
const copy = new Database(target);
copy.pragma("journal_mode = DELETE");
const [check] = copy.pragma("integrity_check");
copy.close();
if (check.integrity_check !== "ok") throw new Error("Backup failed the integrity check");
console.log(`Backup written: ${target}`);

// Keep the newest BACKUP_KEEP backups (default 14).
const keep = Number(process.env.BACKUP_KEEP || 14);
if (Number.isInteger(keep) && keep > 0) {
  const old = readdirSync(dir).filter((f) => /^gk-tunnel-\d{4}-.*Z\.db$/.test(f)).sort().slice(0, -keep);
  for (const file of old) unlinkSync(join(dir, file));
}
