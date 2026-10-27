import "server-only";
import { serverEnv } from "./env";

export const UNKNOWN_IP = "unknown";

/** Host of an Origin header; null for the literal "null" origin or a malformed value, which callers treat as cross-origin. */
export function originHost(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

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

const HEXTET = /^[0-9a-f]{1,4}$/;

/** The 8 hextets of an IPv6 address (embedded dotted IPv4 tail allowed), or null when it is not one. */
function ipv6Hextets(ip: string): string[] | null {
  let a = ip.trim().toLowerCase().replace(/^\[(.*)\]$/, "$1").split("%")[0]!;
  if (!a.includes(":")) return null;
  const v4 = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
  if (v4) {
    const o = v4.slice(2).map(Number);
    if (o.some((n) => n > 255)) return null;
    a = `${v4[1]}${((o[0]! << 8) | o[1]!).toString(16)}:${((o[2]! << 8) | o[3]!).toString(16)}`;
  }
  const halves = a.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  return all.every((h) => HEXTET.test(h)) ? all.map((h) => parseInt(h, 16).toString(16)) : null;
}

/**
 * What a per-IP rate limit counts (D-D22): an IPv6 client by its /64 (one subscriber usually holds the whole
 * prefix, so rotating addresses inside it must not reset the limit); an IPv4-mapped IPv6 address as plain IPv4;
 * anything else unchanged. Audit hashes keep the full address.
 */
export function rateLimitSubject(ip: string): string {
  const h = ipv6Hextets(ip);
  if (!h) return ip;
  if (h.slice(0, 5).every((x) => x === "0") && h[5] === "ffff") {
    const n = [parseInt(h[6]!, 16), parseInt(h[7]!, 16)];
    return `${n[0]! >> 8}.${n[0]! & 255}.${n[1]! >> 8}.${n[1]! & 255}`;
  }
  return `${h.slice(0, 4).join(":")}::/64`;
}
