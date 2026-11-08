import "server-only";
import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

// SSRF guard for import image URLs (docs/SECURITY.md §9, D-19). Admin-triggered only. The rules:
// https only, default port only, no credentials; the host is resolved and EVERY address must be public;
// the socket then connects to the vetted address (no second DNS lookup, so rebinding cannot swap it)
// while TLS/SNI and the Host header keep the original name; redirects are followed manually (<= 3),
// each hop fully re-validated; 10 s overall deadline; <= 10 MB; the response must be an image.

export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_FETCH_BYTES = 10 * 1024 * 1024;
export const MAX_REDIRECTS = 3;

export class SsrfError extends Error {
  constructor(
    readonly code: "BAD_URL" | "BLOCKED" | "DNS" | "TIMEOUT" | "TOO_LARGE" | "NOT_IMAGE" | "HTTP" | "REDIRECTS" | "NETWORK",
    message: string,
  ) {
    super(message);
    this.name = "SsrfError";
  }
}

// ── IP classification ────────────────────────────────────────────────────────

function parseV4(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const out: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    out.push(n);
  }
  return out;
}

/** True when an IPv4 address is NOT globally routable public space. */
function v4Blocked(b: number[]): boolean {
  const [a, b1, b2] = [b[0]!, b[1]!, b[2]!];
  return (
    a === 0 || // "this network"
    a === 10 ||
    (a === 100 && b1 >= 64 && b1 <= 127) || // CGNAT (includes Alibaba metadata 100.100.100.200)
    a === 127 ||
    (a === 169 && b1 === 254) || // link-local incl. cloud metadata 169.254.169.254
    (a === 172 && b1 >= 16 && b1 <= 31) ||
    (a === 192 && b1 === 0 && b2 === 0) || // IETF protocol assignments
    (a === 192 && b1 === 0 && b2 === 2) || // TEST-NET-1
    (a === 192 && b1 === 88 && b2 === 99) || // 6to4 relay
    (a === 192 && b1 === 168) ||
    (a === 198 && (b1 === 18 || b1 === 19)) || // benchmarking
    (a === 198 && b1 === 51 && b2 === 100) || // TEST-NET-2
    (a === 203 && b1 === 0 && b2 === 113) || // TEST-NET-3
    a >= 224 // multicast, reserved, broadcast
  );
}

/** Expands an IPv6 literal to 16 bytes; null when malformed. Zone ids (%eth0) are rejected by the caller. */
function parseV6(input: string): number[] | null {
  let ip = input;
  if (ip.includes("%")) return null;
  // Embedded dotted IPv4 tail (::ffff:1.2.3.4).
  const tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (tail) {
    const v4 = parseV4(tail[1]!);
    if (!v4) return null;
    const hi = ((v4[0]! << 8) | v4[1]!).toString(16);
    const lo = ((v4[2]! << 8) | v4[3]!).toString(16);
    ip = ip.slice(0, ip.length - tail[1]!.length) + `${hi}:${lo}`;
  }
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const toGroups = (s: string) => (s === "" ? [] : s.split(":"));
  const head = toGroups(halves[0]!);
  const rest = halves.length === 2 ? toGroups(halves[1]!) : [];
  if (halves.length === 1 && head.length !== 8) return null;
  if (halves.length === 2 && head.length + rest.length > 7) return null;
  const groups = halves.length === 2 ? [...head, ...Array<string>(8 - head.length - rest.length).fill("0"), ...rest] : head;
  const bytes: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
    const n = parseInt(g, 16);
    bytes.push(n >> 8, n & 0xff);
  }
  return bytes.length === 16 ? bytes : null;
}

function v6Blocked(b: number[]): boolean {
  const word = (i: number) => (b[i * 2]! << 8) | b[i * 2 + 1]!;
  const embeddedV4 = (from: number) => [b[from]!, b[from + 1]!, b[from + 2]!, b[from + 3]!];
  const firstSixZero = [0, 1, 2, 3, 4].every((i) => word(i) === 0);
  if (firstSixZero && word(5) === 0xffff) return v4Blocked(embeddedV4(12)); // IPv4-mapped ::ffff:a.b.c.d
  if (firstSixZero && word(5) === 0) return true; // ::, ::1, IPv4-compatible ::a.b.c.d
  if (word(0) === 0x64 && word(1) === 0xff9b && [2, 3, 4, 5].every((i) => word(i) === 0)) return v4Blocked(embeddedV4(12)); // NAT64
  if (word(0) === 0x2002) return v4Blocked(embeddedV4(2)); // 6to4 embeds the v4 address
  // Only global unicast 2000::/3 may pass...
  if ((b[0]! & 0xe0) !== 0x20) return true; // fc00::/7 ULA, fe80::/10, fec0::/10, ff00::/8, ::/8 and the rest
  // ...minus special-purpose blocks inside it.
  if (word(0) === 0x2001 && word(1) < 0x200) return true; // 2001::/23 (Teredo, benchmarking, ORCHID, documentation...)
  if (word(0) === 0x2001 && word(1) === 0xdb8) return true; // documentation
  if (word(0) === 0x3fff && (word(1) & 0xf000) === 0) return true; // documentation 3fff::/20
  return false;
}

/** True when `ip` (v4 or v6 literal, no brackets) must not be fetched. Unparseable input is blocked. */
export function isBlockedIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) {
    const b = parseV4(ip);
    return b === null || v4Blocked(b);
  }
  if (family === 6) {
    const b = parseV6(ip);
    return b === null || v6Blocked(b);
  }
  return true;
}

// ── URL validation ───────────────────────────────────────────────────────────

/**
 * Parses and checks the URL itself. WHATWG URL parsing already canonicalizes decimal/hex/octal IPv4 forms
 * (https://2130706433/ and https://0x7f000001/ both become 127.0.0.1), so the literal check below sees the real address.
 */
export function parseFetchUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new SsrfError("BAD_URL", "Not a valid URL.");
  }
  if (url.protocol !== "https:") throw new SsrfError("BAD_URL", "Only https image URLs are allowed.");
  if (url.username || url.password) throw new SsrfError("BAD_URL", "URLs with credentials are not allowed.");
  if (url.port && url.port !== "443") throw new SsrfError("BAD_URL", "Only the default https port is allowed.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!host) throw new SsrfError("BAD_URL", "Not a valid URL.");
  if (isIP(host) && isBlockedIp(host)) throw new SsrfError("BLOCKED", "That address is not allowed.");
  const lower = host.toLowerCase().replace(/\.$/, "");
  if (lower === "localhost" || lower.endsWith(".localhost") || lower.endsWith(".internal") || lower.endsWith(".local")) {
    throw new SsrfError("BLOCKED", "That host is not allowed.");
  }
  return url;
}

export type ResolvedAddress = { address: string; family: 4 | 6 };
export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

export const defaultResolver: Resolver = async (hostname) => {
  const all = await dnsLookup(hostname, { all: true, verbatim: true });
  return all.map((a) => ({ address: a.address, family: a.family === 6 ? 6 : 4 }));
};

/** Resolves the host and requires every address to be public; returns the vetted addresses (IP literals pass through). */
export async function resolvePublic(url: URL, resolve: Resolver = defaultResolver): Promise<ResolvedAddress[]> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const literal = isIP(host);
  if (literal) {
    if (isBlockedIp(host)) throw new SsrfError("BLOCKED", "That address is not allowed.");
    return [{ address: host, family: literal === 6 ? 6 : 4 }];
  }
  let addresses: ResolvedAddress[];
  try {
    addresses = await resolve(host);
  } catch {
    throw new SsrfError("DNS", "The host could not be resolved.");
  }
  if (addresses.length === 0) throw new SsrfError("DNS", "The host could not be resolved.");
  // ALL addresses must be public: a mixed answer is a rebinding/split-horizon attempt.
  if (addresses.some((a) => isBlockedIp(a.address))) throw new SsrfError("BLOCKED", "That host resolves to a private address.");
  return addresses;
}

// ── Transport ────────────────────────────────────────────────────────────────

export type TransportResponse = {
  status: number;
  headers: Record<string, string | undefined>;
  body: AsyncIterable<Uint8Array>;
  destroy: () => void;
};
export type Transport = (args: { url: URL; address: ResolvedAddress; signal: AbortSignal; accept?: string }) => Promise<TransportResponse>;

const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/*;q=0.5";

/** HTTPS GET to a pre-vetted IP: servername/Host stay the original hostname, so certificates are still verified. */
export const httpsTransport: Transport = ({ url, address, signal, accept = IMAGE_ACCEPT }) =>
  new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const req = httpsRequest(
      {
        host: address.address,
        family: address.family,
        port: 443,
        method: "GET",
        path: `${url.pathname}${url.search}`,
        servername: isIP(host) ? undefined : host,
        headers: { Host: url.host, Accept: accept, "Accept-Encoding": "identity", "User-Agent": "catalogue-import/1.0" },
        signal,
        agent: false,
        rejectUnauthorized: true,
      },
      (res) => {
        const headers: Record<string, string | undefined> = {};
        for (const [k, v] of Object.entries(res.headers)) headers[k] = Array.isArray(v) ? v[0] : v;
        resolve({ status: res.statusCode ?? 0, headers, body: res, destroy: () => res.destroy() });
      },
    );
    req.on("error", reject);
    req.end();
  });

export type FetchOptions = {
  resolve?: Resolver;
  transport?: Transport;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
};

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

/**
 * Fetches an image through the guard and returns its bytes. Throws SsrfError for every refusal.
 * The caller must still run the bytes through processImage (magic bytes, re-encode).
 */
export function fetchImageSafely(input: string, options: FetchOptions = {}): Promise<{ bytes: Buffer; contentType: string; finalUrl: string }> {
  return fetchSafely(input, options, { accept: IMAGE_ACCEPT, allow: (t) => t.startsWith("image/"), what: "image" });
}

/** Same guard for an HTML page (supplier album pages read for their title, D-D31). The body is text, never executed. */
export async function fetchPageSafely(input: string, options: FetchOptions = {}): Promise<{ html: string; finalUrl: string }> {
  const { bytes, finalUrl } = await fetchSafely(input, { maxBytes: 2 * 1024 * 1024, ...options }, {
    accept: "text/html,application/xhtml+xml;q=0.9",
    allow: (t) => t === "text/html" || t === "application/xhtml+xml",
    what: "page",
  });
  return { html: bytes.toString("utf8"), finalUrl };
}

type Kind = { accept: string; allow: (contentType: string) => boolean; what: "image" | "page" };

async function fetchSafely(input: string, options: FetchOptions, kind: Kind): Promise<{ bytes: Buffer; contentType: string; finalUrl: string }> {
  const resolve = options.resolve ?? defaultResolver;
  const transport = options.transport ?? httpsTransport;
  const maxBytes = options.maxBytes ?? MAX_FETCH_BYTES;
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? FETCH_TIMEOUT_MS);
  try {
    let url = parseFetchUrl(input);
    for (let hop = 0; ; hop++) {
      const addresses = await resolvePublic(url, resolve);
      let response: TransportResponse | undefined;
      let lastError: unknown;
      for (const address of addresses.slice(0, 3)) {
        try {
          response = await transport({ url, address, signal: controller.signal, accept: kind.accept });
          break;
        } catch (e) {
          lastError = e;
          if (controller.signal.aborted) break;
        }
      }
      if (!response) {
        if (controller.signal.aborted) throw new SsrfError("TIMEOUT", `The ${kind.what === "image" ? "image" : "page"} server took too long to respond.`);
        throw new SsrfError("NETWORK", `The ${kind.what === "image" ? "image" : "page"} server could not be reached${lastError instanceof Error ? "" : "."}`);
      }

      if (REDIRECT_STATUS.has(response.status)) {
        response.destroy();
        const location = response.headers.location;
        if (!location) throw new SsrfError("HTTP", "Redirect without a location.");
        if (hop >= maxRedirects) throw new SsrfError("REDIRECTS", "Too many redirects.");
        url = parseFetchUrl(new URL(location, url).toString()); // full re-validation of the next hop
        continue;
      }
      if (response.status !== 200) {
        response.destroy();
        throw new SsrfError("HTTP", `The ${kind.what === "image" ? "image" : "page"} server answered ${response.status}.`);
      }
      const contentType = (response.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
      if (!kind.allow(contentType)) {
        response.destroy();
        throw new SsrfError("NOT_IMAGE", kind.what === "image" ? "That URL is not an image." : "That URL is not a web page.");
      }
      const declared = Number(response.headers["content-length"] ?? "0");
      if (declared > maxBytes) {
        response.destroy();
        throw new SsrfError("TOO_LARGE", kind.what === "image" ? "The image is larger than 10 MB." : "The page is too large.");
      }
      const chunks: Buffer[] = [];
      let total = 0;
      try {
        for await (const chunk of response.body) {
          total += chunk.byteLength;
          if (total > maxBytes) {
            response.destroy();
            throw new SsrfError("TOO_LARGE", kind.what === "image" ? "The image is larger than 10 MB." : "The page is too large.");
          }
          chunks.push(Buffer.from(chunk));
        }
      } catch (e) {
        if (e instanceof SsrfError) throw e;
        if (controller.signal.aborted) throw new SsrfError("TIMEOUT", `The ${kind.what === "image" ? "image" : "page"} server took too long to respond.`);
        throw new SsrfError("NETWORK", "The download was interrupted.");
      }
      return { bytes: Buffer.concat(chunks), contentType, finalUrl: url.toString() };
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Convenience for callers/tests: the refusal reason for a URL without fetching it (URL + DNS checks only). */
export async function checkFetchUrl(input: string, resolve: Resolver = defaultResolver): Promise<void> {
  await resolvePublic(parseFetchUrl(input), resolve);
}

