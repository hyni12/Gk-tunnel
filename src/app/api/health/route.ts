import { db } from "@/lib/server/db";
import { fail, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await db.$queryRaw`SELECT 1`;
    return json({ status: "ok" });
  } catch {
    return fail(503, "Database unavailable");
  }
}
