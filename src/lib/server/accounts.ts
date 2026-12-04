import "server-only";
import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { AccountError, createAccountService, type Actor } from "./account-service";
import { clientIp, fail, json, readAuthedBody } from "./http";
import { getSshProvider } from "./ssh";

export const accountService = () => createAccountService(getSshProvider());
export type AccountService = ReturnType<typeof accountService>;

export function parseId(value: string): number | null {
  return /^[1-9]\d{0,9}$/.test(value) ? Number(value) : null;
}

export function errorResponse(error: unknown): NextResponse {
  if (error instanceof AccountError) return fail(error.status, error.message);
  console.error("Account request failed:", error instanceof Error ? error.name : "unknown");
  return fail(500, "Something went wrong");
}

export type IdContext = { params: Promise<{ id: string }> };

/** Authentication, origin check, validation and error handling for every change to one account. */
export async function accountMutation<T>(request: Request, context: IdContext, schema: ZodType<T>,
  run: (service: AccountService, actor: Actor, id: number, data: T) => Promise<unknown>) {
  const body = await readAuthedBody(request, schema);
  if ("response" in body) return body.response;
  const id = parseId((await context.params).id);
  if (!id) return fail(404, "Account not found");
  try {
    const account = await run(accountService(), { ip: clientIp(request) }, id, body.data as T);
    return json({ ok: true, ...(account ? { account } : {}) });
  } catch (error) {
    return errorResponse(error);
  }
}
