import "server-only";
import { safeEqual, sha256 } from "./crypto";
import { serverEnv } from "./env";

/**
 * Vercel Cron sends `Authorization: Bearer ${CRON_SECRET}`. Constant-time compare (hashing both sides
 * first removes the length leak). With no CRON_SECRET configured every request is rejected, in every
 * environment, so a missing secret can never open the jobs.
 */
export function isCronAuthorized(authorizationHeader: string | null, secret: string | undefined): boolean {
  if (!secret || !authorizationHeader) return false;
  const match = /^Bearer (.+)$/.exec(authorizationHeader);
  if (!match) return false;
  return safeEqual(sha256(match[1]!), sha256(secret));
}

/** Route-handler helper: checks the request against the configured CRON_SECRET. */
export const isCronRequest = (request: Request): boolean => isCronAuthorized(request.headers.get("authorization"), serverEnv().CRON_SECRET);
