export const SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;
export const SESSION_IDLE_MS = 2 * 60 * 60 * 1000;
export const RATE_WINDOW_MS = 15 * 60 * 1000;
export const MAX_ATTEMPTS_PER_IP = 5;
export const MAX_ATTEMPTS_GLOBAL = 30;

/** Secure by default in production; must be explicitly disabled. */
export function cookieSecure(): boolean {
  if (process.env.COOKIE_SECURE === "false") return false;
  return process.env.COOKIE_SECURE === "true" || process.env.NODE_ENV === "production";
}

export function sessionCookieName(): string {
  return cookieSecure() ? "__Host-gk_session" : "gk_session";
}
