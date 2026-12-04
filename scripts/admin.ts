/**
 * Server-console administrator setup. Usage:
 *   npm run admin:init             create the single administrator
 *   npm run admin:reset-password   set a new password, sign out all sessions, clear lockouts
 * Passwords are typed at a hidden prompt (or piped on stdin), never passed as arguments.
 */
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { audit } from "../src/lib/server/audit";
import { db } from "../src/lib/server/db";
import { hashPassword } from "../src/lib/server/password";
import { displayNameSchema, newPasswordSchema, usernameSchema } from "../src/lib/validation";

let muted = false;
const output = new Writable({
  write(chunk, _encoding, done) { if (!muted) process.stdout.write(chunk); done(); },
});
const rl = createInterface({ input: process.stdin, output, terminal: Boolean(process.stdin.isTTY) });
const lines = rl[Symbol.asyncIterator]();

async function ask(question: string, hidden = false): Promise<string> {
  process.stdout.write(question);
  muted = hidden;
  const next = await lines.next();
  muted = false;
  if (hidden) process.stdout.write("\n");
  if (next.done) throw new Error("Input ended unexpectedly");
  return next.value;
}

async function askPassword() {
  const password = newPasswordSchema.parse(await ask("Password (min 12 characters, hidden): ", true));
  if (password !== (await ask("Repeat password: ", true))) throw new Error("Passwords do not match");
  return password;
}

async function main() {
  const mode = process.argv[2];
  const existing = await db.administrator.findUnique({ where: { id: 1 } });

  if (mode === "init") {
    if (existing) throw new Error("An administrator already exists. Use: npm run admin:reset-password");
    const username = usernameSchema.parse(await ask("Username: "));
    const displayName = displayNameSchema.parse(await ask("Display name: "));
    const passwordHash = await hashPassword(await askPassword());
    await db.administrator.create({ data: { id: 1, username, displayName, passwordHash } });
    await db.appSetting.upsert({ where: { key: "initializedAt" }, update: {}, create: { key: "initializedAt", value: new Date().toISOString() } });
    await audit("admin.created");
    console.log("Administrator created.");
  } else if (mode === "reset") {
    if (!existing) throw new Error("No administrator yet. Use: npm run admin:init");
    const passwordHash = await hashPassword(await askPassword());
    await db.$transaction([
      db.administrator.update({ where: { id: 1 }, data: { passwordHash, passwordChangedAt: new Date() } }),
      db.session.deleteMany(),
      db.loginAttempt.deleteMany(),
    ]);
    await audit("admin.password_reset");
    console.log(`Password reset for "${existing.username}". All sessions signed out.`);
  } else {
    throw new Error("Usage: admin.ts <init|reset>");
  }
}

main()
  .catch((error) => {
    console.error(error?.issues?.[0]?.message ?? error.message);
    process.exitCode = 1;
  })
  .finally(async () => { rl.close(); await db.$disconnect(); });
