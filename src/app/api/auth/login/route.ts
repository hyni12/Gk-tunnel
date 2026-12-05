import { audit, auditOnce } from "@/lib/server/audit";
import { RATE_WINDOW_MS } from "@/lib/server/config";
import { db } from "@/lib/server/db";
import { clientIp, fail, json, readBody } from "@/lib/server/http";
import { hashPassword, verifyPassword } from "@/lib/server/password";
import { clearAttempts, takeAttempt } from "@/lib/server/rate-limit";
import { createSession } from "@/lib/server/session";
import { loginSchema } from "@/lib/validation";

// Verified against when the username is wrong, so response time does not reveal it.
let dummyHash: Promise<string> | undefined;

export async function POST(request: Request) {
  const body = await readBody(request, loginSchema);
  if ("response" in body) return body.response;
  const ip = clientIp(request);

  if (!(await takeAttempt("login", ip))) {
    await auditOnce("auth.rate_limited", RATE_WINDOW_MS, ip);
    return fail(429, "Too many attempts. Try again in 15 minutes.");
  }

  const admin = await db.administrator.findUnique({ where: { username: body.data.username } });
  dummyHash ??= hashPassword("not-a-real-password");
  const valid = await verifyPassword(body.data.password, admin?.passwordHash ?? (await dummyHash));
  if (!admin || !valid) {
    await audit("auth.login_failed", ip);
    return fail(401, "Incorrect username or password");
  }

  await clearAttempts("login", ip);
  await createSession(admin.id);
  await audit("auth.login", ip);
  return json({ ok: true });
}
