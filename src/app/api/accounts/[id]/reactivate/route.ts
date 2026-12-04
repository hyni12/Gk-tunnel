import { emptySchema } from "@/lib/accounts";
import { accountMutation, type IdContext } from "@/lib/server/accounts";

export const POST = (request: Request, context: IdContext) =>
  accountMutation(request, context, emptySchema, (s, actor, id) => s.setSuspended(actor, id, false));
