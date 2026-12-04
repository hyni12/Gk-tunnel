import { resetPasswordSchema } from "@/lib/accounts";
import { accountMutation, type IdContext } from "@/lib/server/accounts";

export const PUT = (request: Request, context: IdContext) =>
  accountMutation(request, context, resetPasswordSchema, (s, actor, id, data) => s.resetPassword(actor, id, data.password));
