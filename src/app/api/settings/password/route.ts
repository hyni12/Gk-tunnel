import { audit } from "@/lib/server/audit";
import { db } from "@/lib/server/db";
import { clientIp, fail, json, readAuthedBody } from "@/lib/server/http";
import { hashPassword, verifyPassword } from "@/lib/server/password";
import { clearAttempts, takeAttempt } from "@/lib/server/rate-limit";
import { createSession } from "@/lib/server/session";
import { passwordChangeSchema } from "@/lib/validation";

export async function PUT(request: Request) {
  const body = await readAuthedBody(request, passwordChangeSchema);
  if ("response" in body) return body.response;
  const ip = clientIp(request);
  if (!(await takeAttempt("password", ip))) return fail(429, "Too many attempts. Try again in 15 minutes.");

  const admin = await db.administrator.findUniqueOrThrow({ where: { id: body.admin.id } });
  if (!(await verifyPassword(body.data.currentPassword, admin.passwordHash))) {
    return fail(400, "Current password is incorrect");
  }

  const passwordHash = await hashPassword(body.data.newPassword);
  await db.$transaction([
    db.administrator.update({ where: { id: admin.id }, data: { passwordHash, passwordChangedAt: new Date() } }),
    db.session.deleteMany({ where: { adminId: admin.id } }),
  ]);
  await clearAttempts("password", ip);
  await createSession(admin.id); // other devices are signed out; this one gets a fresh session
  await audit("settings.password_changed", ip);
  return json({ ok: true });
}
