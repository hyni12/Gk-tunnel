import { emptySchema } from "@/lib/accounts";
import { accountMutation, type IdContext } from "@/lib/server/accounts";

/** Sets the measured data usage back to zero. */
export const POST = (request: Request, context: IdContext) =>
  accountMutation(request, context, emptySchema, (s, actor, id) => s.resetUsage(actor, id));
