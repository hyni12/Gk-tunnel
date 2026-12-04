import { audit } from "@/lib/server/audit";
import { db } from "@/lib/server/db";
import { clientIp, json, readAuthedBody } from "@/lib/server/http";
import { themeSchema } from "@/lib/validation";

export async function PUT(request: Request) {
  const body = await readAuthedBody(request, themeSchema);
  if ("response" in body) return body.response;
  await db.administrator.update({ where: { id: body.admin.id }, data: { themePreference: body.data.theme } });
  await audit("settings.theme_changed", clientIp(request), body.data.theme);
  return json({ ok: true });
}
