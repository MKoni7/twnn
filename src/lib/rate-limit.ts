import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db/client";
import { rateLimitHits } from "@/db/schema";
import { hashIp, sha256Hex } from "./crypto";
import { UNKNOWN_IP } from "./request";

export type RateLimitInput = { bucket: string; key: string; limit: number; windowSeconds: number };
export type RateLimitResult = { allowed: boolean; remaining: number; resetAt: Date };

/** PROPOSED values (docs/SECURITY.md §7), kept in code constants. */
export const RATE_LIMITS = {
  /** Admin product image uploads (SECURITY §7: 30/hour/IP, PROPOSED). */
  adminUpload: { bucket: "admin_upload", limit: 30, windowSeconds: 60 * 60 },
  adminLogin: { bucket: "admin_login", limit: 10, windowSeconds: 15 * 60 },
  /** Requests with no trustworthy client IP share this bucket (L-2). */
  adminLoginUnknownIp: { bucket: "admin_login_unknown_ip", limit: 20, windowSeconds: 15 * 60 },
  /** Per normalized email, so a distributed attack on one account is throttled (PROPOSED). */
  adminLoginAccount: { bucket: "admin_login_account", limit: 5, windowSeconds: 15 * 60 },
  /** Across all sources (PROPOSED). */
  adminLoginGlobal: { bucket: "admin_login_global", limit: 100, windowSeconds: 15 * 60 },
  /** Public order requests (SECURITY §7: 5/hour/IP, D-P2). */
  orderRequest: { bucket: "order_request", limit: 5, windowSeconds: 60 * 60 },
  /** Requests with no trustworthy client IP share one stricter-per-person, looser-overall bucket. */
  orderRequestUnknownIp: { bucket: "order_request_unknown_ip", limit: 20, windowSeconds: 60 * 60 },
  /** Track Order lookups (SECURITY §7: 10/hour/IP). */
  trackLookup: { bucket: "track_lookup", limit: 10, windowSeconds: 60 * 60 },
  trackLookupUnknownIp: { bucket: "track_lookup_unknown_ip", limit: 30, windowSeconds: 60 * 60 },
  /** Quote acceptance by token (PROPOSED). Failed guesses count too, which slows token probing. */
  acceptQuote: { bucket: "accept_quote", limit: 30, windowSeconds: 60 * 60 },
  acceptQuoteUnknownIp: { bucket: "accept_quote_unknown_ip", limit: 60, windowSeconds: 60 * 60 },
} as const;

/**
 * Fixed-window counter in Postgres. The key is SHA-256-hashed before storage.
 * Every call counts as a hit, including rejected ones.
 */
export async function rateLimit({ bucket, key, limit, windowSeconds }: RateLimitInput): Promise<RateLimitResult> {
  const windowMs = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs);
  const [row] = await db
    .insert(rateLimitHits)
    .values({ bucket, keyHash: sha256Hex(key), windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimitHits.bucket, rateLimitHits.keyHash, rateLimitHits.windowStart],
      set: { count: sql`${rateLimitHits.count} + 1` },
    })
    .returning({ count: rateLimitHits.count });
  const count = row!.count;
  return { allowed: count <= limit, remaining: Math.max(0, limit - count), resetAt: new Date(windowStart.getTime() + windowMs) };
}

/** Cron cleanup helper: deletes windows older than `olderThanSeconds`. */
export async function purgeRateLimitHits(olderThanSeconds = 24 * 3600): Promise<void> {
  await db.delete(rateLimitHits).where(sql`${rateLimitHits.windowStart} < now() - make_interval(secs => ${olderThanSeconds})`);
}

type Limit = { bucket: string; limit: number; windowSeconds: number };

/** Per-IP limit using the hashed IP; requests with no usable IP share the `unknown` bucket (L-2). */
export async function rateLimitByIp(known: Limit, unknown: Limit, ip: string | null | undefined): Promise<RateLimitResult> {
  if (!ip || ip === UNKNOWN_IP) return rateLimit({ ...unknown, key: "unknown" });
  return rateLimit({ ...known, key: hashIp(ip) });
}
