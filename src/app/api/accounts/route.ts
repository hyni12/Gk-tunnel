import { createAccountSchema, STATUSES } from "@/lib/accounts";
import { accountService, errorResponse } from "@/lib/server/accounts";
import { clientIp, fail, json, readAuthedBody } from "@/lib/server/http";
import { getSession } from "@/lib/server/session";

export async function GET(request: Request) {
  if (!(await getSession())) return fail(401, "Not signed in");
  const params = new URL(request.url).searchParams;
  const raw = params.get("status");
  const status = STATUSES.find((s) => s === raw);
  if (raw && !status) return fail(400, "Unknown status filter");
  try {
    return json({ accounts: await accountService().list({ query: params.get("q") ?? "", status }) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  const body = await readAuthedBody(request, createAccountSchema);
  if ("response" in body) return body.response;
  try {
    return json({ account: await accountService().create({ ip: clientIp(request) }, body.data) }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
