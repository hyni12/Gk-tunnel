import { z } from "zod";
import { audit } from "@/lib/server/audit";
import { clientIp, json, readAuthedBody } from "@/lib/server/http";
import { destroySession } from "@/lib/server/session";

export async function POST(request: Request) {
  const body = await readAuthedBody(request, z.strictObject({}));
  if ("response" in body) return body.response;
  await destroySession();
  await audit("auth.logout", clientIp(request));
  return json({ ok: true });
}
