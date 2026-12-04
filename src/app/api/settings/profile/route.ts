import { audit } from "@/lib/server/audit";
import { db } from "@/lib/server/db";
import { clientIp, json, readAuthedBody } from "@/lib/server/http";
import { profileSchema } from "@/lib/validation";

export async function PUT(request: Request) {
  const body = await readAuthedBody(request, profileSchema);
  if ("response" in body) return body.response;
  await db.administrator.update({ where: { id: body.admin.id }, data: { displayName: body.data.displayName } });
  await audit("settings.profile_updated", clientIp(request));
  return json({ ok: true });
}
