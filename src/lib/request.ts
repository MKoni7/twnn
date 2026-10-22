import "server-only";

/** Best-effort client IP from proxy headers (Vercel sets x-forwarded-for / x-real-ip). */
export function getClientIp(headers: Pick<Headers, "get">): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || "unknown";
}
