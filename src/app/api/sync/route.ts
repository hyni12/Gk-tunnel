import { z } from "zod";
import { accountService, errorResponse } from "@/lib/server/accounts";
import { clientIp, fail, json, readAuthedBody } from "@/lib/server/http";
import { getSession } from "@/lib/server/session";

const schema = z.object({
  username: z.string().regex(/^[a-z][a-z0-9_-]{2,31}$/, "Invalid username"),
  action: z.enum(["push", "forget", "remove-from-server"]),
}).strict();

export async function GET() {
  if (!(await getSession())) return fail(401, "Not signed in");
  try { return json({ report: await accountService().syncReport() }); } catch (error) { return errorResponse(error); }
}

export async function POST(request: Request) {
  const body = await readAuthedBody(request, schema);
  if ("response" in body) return body.response;
  try { await accountService().repair({ ip: clientIp(request) }, body.data); return json({ ok: true }); } catch (error) { return errorResponse(error); }
}
