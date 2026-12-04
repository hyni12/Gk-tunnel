import { deleteAccountSchema, updateLimitsSchema } from "@/lib/accounts";
import { accountMutation, accountService, errorResponse, parseId, type IdContext } from "@/lib/server/accounts";
import { fail, json } from "@/lib/server/http";
import { getSession } from "@/lib/server/session";

export async function GET(_request: Request, context: IdContext) {
  if (!(await getSession())) return fail(401, "Not signed in");
  const id = parseId((await context.params).id);
  if (!id) return fail(404, "Account not found");
  try {
    return json({ account: await accountService().get(id) });
  } catch (error) {
    return errorResponse(error);
  }
}

export const PUT = (request: Request, context: IdContext) =>
  accountMutation(request, context, updateLimitsSchema, (s, actor, id, data) => s.updateLimits(actor, id, data));

export const DELETE = (request: Request, context: IdContext) =>
  accountMutation(request, context, deleteAccountSchema, (s, actor, id, data) => s.remove(actor, id, data.confirmUsername));
