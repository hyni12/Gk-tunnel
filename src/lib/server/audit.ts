import { db } from "./db";

export type AuditAction =
  | "auth.login" | "auth.login_failed" | "auth.rate_limited" | "auth.logout"
  | "settings.password_changed" | "settings.profile_updated" | "settings.theme_changed"
  | "admin.created" | "admin.password_reset";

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
};

/** Never pass passwords, tokens or other secrets as detail. */
export async function audit(action: AuditAction, ipAddress?: string, detail?: string) {
  await db.auditLog.create({ data: { action, ipAddress, detail } });
}
