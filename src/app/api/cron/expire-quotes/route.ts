import "server-only";
import { connection } from "next/server";
import { isCronRequest } from "@/lib/cron-auth";
import { logger } from "@/lib/logger";
import { expireDueQuotes } from "@/server/services/order-lifecycle";

const headers = { "Cache-Control": "no-store" };

/** Vercel Cron: moves quote_confirmed orders past their expiry to quote_expired (ORDER_LIFECYCLE §2). */
export async function GET(request: Request) {
  await connection();
  if (!isCronRequest(request)) return new Response("Unauthorized", { status: 401, headers });
  try {
    const result = await expireDueQuotes();
    return Response.json({ ok: true, ...result }, { headers });
  } catch (e) {
    logger.error("expire-quotes cron failed", { message: e instanceof Error ? e.message : "unknown" });
    return Response.json({ ok: false }, { status: 500, headers });
  }
}
