import { resolve } from "node:path";

/** File path behind DATABASE_URL ("file:..."); relative paths resolve from the project root. */
export function databasePath() {
  const url = process.env.DATABASE_URL;
  if (!url?.startsWith("file:")) throw new Error('DATABASE_URL must be set and start with "file:"');
  return resolve(url.slice("file:".length));
}
