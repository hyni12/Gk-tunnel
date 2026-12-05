import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

// scrypt (built into Node), parameters from the OWASP password storage guidance.
const N = 2 ** 16;
const R = 8;
const P = 2;
const KEY_LENGTH = 64;

// Each derivation needs about 64 MB. Running them one at a time keeps a burst of
// sign-in requests from exhausting a small server.
const globalQueue = globalThis as unknown as { scryptQueue?: Promise<unknown> };

function derive(password: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> {
  const task = () => runScrypt(password, salt, options);
  const result = (globalQueue.scryptQueue ?? Promise.resolve()).then(task, task);
  globalQueue.scryptQueue = result.catch(() => undefined);
  return result;
}

function runScrypt(password: string, salt: Buffer, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, KEY_LENGTH, { ...options, maxmem: 128 * 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, { N, r: R, p: P });
  return ["scrypt", N, R, P, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const actual = await derive(password, Buffer.from(salt, "base64"), { N: Number(n), r: Number(r), p: Number(p) });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
