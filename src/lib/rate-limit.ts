import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db/client";
import { rateLimitHits } from "@/db/schema";
import { sha256Hex } from "./crypto";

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
