import { extendExpirySchema } from "@/lib/accounts";
import { accountMutation, type IdContext } from "@/lib/server/accounts";

export const PUT = (request: Request, context: IdContext) =>
  accountMutation(request, context, extendExpirySchema, (s, actor, id, data) => s.extendExpiry(actor, id, data.expiryDate));
