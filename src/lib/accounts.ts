/** Account rules shared by the browser and the server. */
import { z } from "zod";

export const SSH_PASSWORD_MIN = 10;
export const MAX_CONNECTIONS = 100;
export const MAX_BANDWIDTH_GB = 1_000_000;
export const STATUSES = ["active", "suspended", "expired"] as const;
export type AccountStatus = (typeof STATUSES)[number];

// Names that belong to the operating system or this application.
const RESERVED = new Set([
  "root", "daemon", "bin", "sys", "sync", "games", "man", "mail", "news", "uucp", "proxy", "backup", "list", "irc",
  "gnats", "nobody", "sshd", "ubuntu", "opc", "admin", "administrator", "sudo", "wheel", "adm", "staff", "users",
  "nginx", "www-data", "messagebus", "syslog", "uuidd", "tcpdump", "landscape", "pollinate", "fwupd-refresh",
  "polkitd", "dnsmasq", "postfix", "mysql", "postgres", "redis", "docker", "gktunnel", "snapd", "lxd", "tss",
]);

const usernameField = z.string()
  .regex(/^[a-z][a-z0-9_-]{2,31}$/, "Username: 3-32 characters, starting with a letter (lowercase letters, numbers, _ -)")
  .refine((v) => !RESERVED.has(v) && !v.startsWith("systemd"), "That username is reserved for the system");

export const sshPasswordSchema = z.string()
  .min(SSH_PASSWORD_MIN, `Password must be at least ${SSH_PASSWORD_MIN} characters`)
  .max(128, "Password must be at most 128 characters")
  .regex(/^[\x20-\x7e]+$/, "Password may only use printable keyboard characters (A-Z, 0-9, symbols, space)");

export const todayUtc = () => new Date().toISOString().slice(0, 10);
export const endOfDayUtc = (date: string) => new Date(`${date}T23:59:59.999Z`);

const maxDate = () => `${new Date().getUTCFullYear() + 10}-12-31`;

export const expiryDateSchema = z.iso.date("Enter a valid expiry date")
  .refine((v) => v >= todayUtc(), "Expiry date cannot be in the past")
  .refine((v) => v <= maxDate(), "Expiry date is too far in the future (10 years at most)");

const bandwidthField = z.number("Bandwidth must be a number")
  .min(0.1, "Bandwidth must be at least 0.1 GB, or unlimited")
  .max(MAX_BANDWIDTH_GB, "Bandwidth allowance is too large")
  .nullable();

const connectionsField = z.number("Connection limit must be a number")
  .int("Connection limit must be a whole number")
  .min(1, "Connection limit must be at least 1")
  .max(MAX_CONNECTIONS, `Connection limit must be at most ${MAX_CONNECTIONS}`);

const descriptionField = z.string().trim().max(500, "Notes must be at most 500 characters");

export const createAccountSchema = z.strictObject({
  username: usernameField,
  password: sshPasswordSchema,
  expiryDate: expiryDateSchema,
  bandwidthLimitGb: bandwidthField,
  maxConnections: connectionsField,
  description: descriptionField.default(""),
}).refine((v) => v.password.toLowerCase() !== v.username, { message: "Password must not be the username" });

export const updateLimitsSchema = z.strictObject({
  bandwidthLimitGb: bandwidthField,
  maxConnections: connectionsField,
  description: descriptionField,
});

export const resetPasswordSchema = z.strictObject({ password: sshPasswordSchema });
export const extendExpirySchema = z.strictObject({ expiryDate: expiryDateSchema });
export const deleteAccountSchema = z.strictObject({ confirmUsername: z.string().max(32) });
export const emptySchema = z.strictObject({});

export const gbToMb = (gb: number | null) => (gb === null ? null : Math.round(gb * 1024));
export const mbToGb = (mb: number | null) => (mb === null ? null : Math.round((mb / 1024) * 100) / 100);
export const MIB = 1024 * 1024;
export const mbToBytes = (mb: number | null) => (mb === null ? null : mb * MIB);
export function formatBytes(n: number): string {
  const u = ["B", "KB", "MB", "GB", "TB"]; let i = 0; let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(i === 0 ? 0 : 2)} ${u[i]}`;
}
export const formatAllowance = (gb: number | null) => (gb === null ? "Unlimited" : `${gb} GB`);

export type AccountView = {
  id: number; username: string; description: string; status: AccountStatus; expired: boolean;
  expiryDate: string; bandwidthLimitGb: number | null; maxConnections: number;
  createdAt: string; passwordChangedAt: string;
  /** null = not measured. Never replace with a made-up number. */
  bandwidthUsedBytes: number | null; currentConnections: number | null;
  /** The data limit was reached: connections are cut and logins refused until the limit is raised or usage reset. */
  overLimit: boolean;
};
