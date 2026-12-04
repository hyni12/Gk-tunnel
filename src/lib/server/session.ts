import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "./db";
import { cookieSecure, SESSION_IDLE_MS, SESSION_MAX_AGE_MS, sessionCookieName } from "./config";

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createSession(adminId: number) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_MS);
  await db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  await db.session.create({ data: { tokenHash: hashToken(token), adminId, expiresAt } });
  (await cookies()).set(sessionCookieName(), token, {
    httpOnly: true, secure: cookieSecure(), sameSite: "strict", path: "/", expires: expiresAt,
  });
}

export const getSession = cache(async () => {
  const token = (await cookies()).get(sessionCookieName())?.value;
  if (!token) return null;
  const tokenHash = hashToken(token);
  const session = await db.session.findUnique({
    where: { tokenHash },
    include: { admin: { select: { id: true, username: true, displayName: true, themePreference: true, passwordChangedAt: true, createdAt: true } } },
  });
  if (!session) return null;
  const now = Date.now();
  if (session.expiresAt.getTime() <= now || now - session.lastSeenAt.getTime() > SESSION_IDLE_MS) {
    await db.session.deleteMany({ where: { tokenHash } });
    return null;
  }
  if (now - session.lastSeenAt.getTime() > 60_000) {
    await db.session.updateMany({ where: { tokenHash }, data: { lastSeenAt: new Date(now) } });
  }
  return session;
});

/** Call at the top of every protected page. */
export async function requireAdmin() {
  const session = await getSession();
  if (!session) redirect("/login");
  return session.admin;
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(sessionCookieName())?.value;
  if (token) await db.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  jar.set(sessionCookieName(), "", { httpOnly: true, secure: cookieSecure(), sameSite: "strict", path: "/", maxAge: 0 });
}
