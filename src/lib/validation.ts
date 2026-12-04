import { z } from "zod";

export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];

export const PASSWORD_MIN = 12;

export const usernameSchema = z.string().trim().toLowerCase()
  .regex(/^[a-z0-9_.-]{3,32}$/, "Username: 3-32 characters (letters, numbers, . _ -)");

export const newPasswordSchema = z.string()
  .min(PASSWORD_MIN, `Password must be at least ${PASSWORD_MIN} characters`)
  .max(128, "Password must be at most 128 characters");

export const displayNameSchema = z.string().trim().min(1, "Display name is required").max(64);

export const loginSchema = z.strictObject({
  username: z.string().trim().toLowerCase().min(1).max(32),
  password: z.string().min(1).max(128),
});

export const passwordChangeSchema = z.strictObject({
  currentPassword: z.string().min(1).max(128),
  newPassword: newPasswordSchema,
  confirmPassword: z.string().max(128),
}).refine((v) => v.newPassword === v.confirmPassword, { message: "New passwords do not match" })
  .refine((v) => v.newPassword !== v.currentPassword, { message: "New password must differ from the current one" });

export const themeSchema = z.strictObject({ theme: z.enum(THEMES) });
export const profileSchema = z.strictObject({ displayName: displayNameSchema });
