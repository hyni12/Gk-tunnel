import "server-only";
import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { getSession } from "./session";

export const json = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const fail = (status: number, error: string) => json({ error }, status);

export function clientIp(request: Request): string {
  if (process.env.TRUST_PROXY !== "true") return "direct";
  return request.headers.get("x-real-ip")?.slice(0, 64) || "unknown";
}

/** CSRF defence on top of SameSite=Strict: the Origin header must match ours. */
function originAllowed(request: Request): boolean {
  const origin = request.headers.get("origin");
  const expected = process.env.APP_ORIGIN;
  if (!origin) return false;
  if (expected) return origin === expected.replace(/\/$/, "");
  if (process.env.NODE_ENV === "production") return false;
  return URL.canParse(origin) && new URL(origin).host === request.headers.get("host");
}

const MAX_BODY = 4096;

export async function readBody<T>(request: Request, schema: ZodType<T>): Promise<{ data: T } | { response: NextResponse }> {
  if (!originAllowed(request)) return { response: fail(403, "Request origin not allowed") };
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return { response: fail(415, "Expected JSON") };
  }
  const text = await request.text();
  if (text.length > MAX_BODY) return { response: fail(413, "Request too large") };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { response: fail(400, "Invalid JSON") }; }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { response: fail(400, parsed.error.issues[0]?.message ?? "Invalid input") };
  return { data: parsed.data };
}

export async function readAuthedBody<T>(request: Request, schema: ZodType<T>) {
  const session = await getSession();
  if (!session) return { response: fail(401, "Not signed in") };
  const body = await readBody(request, schema);
  return "response" in body ? body : { data: body.data, admin: session.admin };
}
