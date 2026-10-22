import "server-only";
import { connection } from "next/server";
import { isCronRequest } from "@/lib/cron-auth";
import { logger } from "@/lib/logger";
import { purgeRateLimitHits } from "@/lib/rate-limit";
import { purgeExpiredUploads } from "@/server/services/uploads";

const headers = { "Cache-Control": "no-store" };

/** Vercel Cron: deletes rate-limit windows older than a day and expired unattached uploads (D-D16). */
export async function GET(request: Request) {
  await connection();
  if (!isCronRequest(request)) return new Response("Unauthorized", { status: 401, headers });
  try {
    await purgeRateLimitHits(24 * 3600);
    const uploadsPurged = await purgeExpiredUploads();
    return Response.json({ ok: true, uploadsPurged }, { headers });
  } catch (e) {
    logger.error("cleanup cron failed", { message: e instanceof Error ? e.message : "unknown" });
    return Response.json({ ok: false }, { status: 500, headers });
  }
}
