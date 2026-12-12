import { db } from "./db";

export type AuditAction =
  | "auth.login" | "auth.login_failed" | "auth.rate_limited" | "auth.logout"
  | "settings.password_changed" | "settings.profile_updated" | "settings.theme_changed"
  | "admin.created" | "admin.password_reset"
  | "account.created" | "account.suspended" | "account.reactivated" | "account.deleted"
  | "account.password_reset" | "account.expiry_extended" | "account.limits_updated" | "account.operation_failed"
  | "session.disconnected" | "sync.repaired" | "account.usage_reset";

export const AUDIT_LABELS: Record<AuditAction, string> = {
  "auth.login": "Signed in",
  "auth.login_failed": "Failed sign-in attempt",
  "auth.rate_limited": "Sign-in blocked by rate limit",
  "auth.logout": "Signed out",
  "settings.password_changed": "Password changed",
  "settings.profile_updated": "Profile updated",
  "settings.theme_changed": "Theme preference changed",
  "admin.created": "Administrator created",
  "admin.password_reset": "Password reset from server console",
  "account.created": "SSH account created",
  "account.suspended": "SSH account suspended",
  "account.reactivated": "SSH account reactivated",
  "account.deleted": "SSH account deleted",
  "account.password_reset": "SSH account password reset",
  "account.expiry_extended": "SSH account expiry extended",
  "account.limits_updated": "SSH account settings updated",
  "account.operation_failed": "SSH account operation failed",
  "session.disconnected": "Connections closed by administrator",
  "sync.repaired": "Dashboard and server synchronised",
  "account.usage_reset": "SSH account data usage reset",
};

/** Oldest entries beyond this are dropped, so the log cannot fill the disk. */
export const AUDIT_KEEP = 5000;

/** Never pass passwords, tokens or other secrets as detail. */
export async function audit(action: AuditAction, ipAddress?: string, detail?: string) {
  const { id } = await db.auditLog.create({ data: { action, ipAddress, detail } });
  await db.auditLog.deleteMany({ where: { id: { lte: id - AUDIT_KEEP } } });
}

/** Records an event at most once per window and address, for events a stranger can repeat endlessly. */
export async function auditOnce(action: AuditAction, windowMs: number, ipAddress: string) {
  const since = new Date(Date.now() - windowMs);
  if (await db.auditLog.findFirst({ where: { action, ipAddress, createdAt: { gte: since } }, select: { id: true } })) return;
  await audit(action, ipAddress);
}
