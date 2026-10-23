import "server-only";
import { serverEnv } from "./env";

export const UNKNOWN_IP = "unknown";

/**
 * Client IP for rate limiting and audit hashes (L-2). Preference order:
 * 1. `x-vercel-forwarded-for` (set by Vercel's edge; not client-controllable there),
 * 2. `x-real-ip` (only trustworthy on Vercel, which overwrites it; behind any other proxy a client can forge it),
 * 3. the left-most `x-forwarded-for` entry, ONLY when TRUST_PROXY_XFF=1 (a client can otherwise
 *    send any value and dodge per-IP limits).
 * Requests with no usable IP return "unknown"; callers put those in a separate strict bucket.
 */
export function getClientIp(headers: Pick<Headers, "get">, trustXff = serverEnv().TRUST_PROXY_XFF === "1"): string {
  const first = (v: string | null) => v?.split(",")[0]?.trim() || undefined;
  return (
    first(headers.get("x-vercel-forwarded-for")) ??
    first(headers.get("x-real-ip")) ??
    (trustXff ? first(headers.get("x-forwarded-for")) : undefined) ??
    UNKNOWN_IP
  );
}
