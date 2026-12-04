import { db } from "./db";
import { MAX_ATTEMPTS_GLOBAL, MAX_ATTEMPTS_PER_IP, RATE_WINDOW_MS } from "./config";

// The app runs as one process, so a promise chain is enough to stop
// parallel requests from all slipping under the limit at once.
let queue: Promise<unknown> = Promise.resolve();
function serialize<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task, task);
  queue = result.catch(() => undefined);
  return result;
}

/** Counts this attempt and says whether it may proceed. */
export function takeAttempt(scope: "login" | "password", ip: string): Promise<boolean> {
  return serialize(async () => {
    const since = new Date(Date.now() - RATE_WINDOW_MS);
    await db.loginAttempt.deleteMany({ where: { createdAt: { lt: since } } });
    const [perIp, global] = await Promise.all([
      db.loginAttempt.count({ where: { key: `${scope}:${ip}` } }),
      db.loginAttempt.count({ where: { key: { startsWith: `${scope}:` } } }),
    ]);
    if (perIp >= MAX_ATTEMPTS_PER_IP || global >= MAX_ATTEMPTS_GLOBAL) return false;
    await db.loginAttempt.create({ data: { key: `${scope}:${ip}` } });
    return true;
  });
}

export async function clearAttempts(scope: "login" | "password", ip: string) {
  await db.loginAttempt.deleteMany({ where: { key: `${scope}:${ip}` } });
}
