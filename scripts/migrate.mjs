// Applies prisma/migrations/*/migration.sql in order, once each, inside a transaction.
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { databasePath } from "./db-path.mjs";

process.umask(0o077);
const path = databasePath();
mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
const db = new Database(path);
chmodSync(path, 0o600);
db.pragma("journal_mode = WAL");
db.exec("CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, appliedAt TEXT NOT NULL)");

const root = "prisma/migrations";
const names = readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
let applied = 0;
for (const name of names) {
  const sql = readFileSync(join(root, name, "migration.sql"), "utf8");
  const checksum = createHash("sha256").update(sql).digest("hex");
  const row = db.prepare("SELECT checksum FROM _migrations WHERE name = ?").get(name);
  if (row) {
    if (row.checksum !== checksum) throw new Error(`Migration ${name} was changed after being applied`);
    continue;
  }
  db.transaction(() => {
    db.exec(sql);
    db.prepare("INSERT INTO _migrations VALUES (?, ?, ?)").run(name, checksum, new Date().toISOString());
  })();
  console.log(`Applied ${name}`);
  applied++;
}
console.log(applied ? "Database is up to date." : "Nothing to apply; database is up to date.");
db.close();
