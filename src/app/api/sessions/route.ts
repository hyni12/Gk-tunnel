import { z } from "zod";
import { accountService, errorResponse } from "@/lib/server/accounts";
import { clientIp, fail, json, readAuthedBody } from "@/lib/server/http";
import { getSession } from "@/lib/server/session";

const schema = z.object({ username: z.string().regex(/^[a-z][a-z0-9_-]{2,31}$/, "Invalid username") }).strict();

export async function GET() {
  if (!(await getSession())) return fail(401, "Not signed in");
  try { return json({ sessions: await accountService().sessions() }); } catch (error) { return errorResponse(error); }
}

/** Closes every open connection of one user. */
export async function POST(request: Request) {
  const body = await readAuthedBody(request, schema);
  if ("response" in body) return body.response;
  try { return json({ ok: true, closed: await accountService().disconnect({ ip: clientIp(request) }, body.data.username) }); } catch (error) { return errorResponse(error); }
}
