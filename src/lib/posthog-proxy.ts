// Pure helpers for the same-origin PostHog proxy (src/app/ingest/[...path]/route.ts, D-D26).
// The proxy is deliberately narrow: an allow-list of paths, an allow-list of request and response headers,
// a bounded body. Nothing from the visitor's browser identity (cookies, Authorization, client IP) reaches PostHog.

const DEFAULT_TARGET = "https://us.i.posthog.com";

/** posthog-js ingestion endpoints, POST only. `/e/` is the default; `/i/v0/e/` is the newer remote-config name. */
const POST_PATHS = new Set(["/e", "/e/", "/i/v0/e", "/i/v0/e/", "/batch", "/batch/"]);

/** Lazy-loaded posthog-js extension bundles, served by the assets host, GET only. */
const STATIC_PATH = /^\/static\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.js$/;

export type IngestRoute = { upstream: "api" | "assets"; path: string };

/**
 * Maps a request to an upstream endpoint or null (404). Deliberately absent: `/flags/` and `/decide/` (their
 * `person_properties` carry `$initial_current_url`, outside `before_send`), `array/<key>/config*` (remote
 * config is off via `advanced_disable_flags`), session recording (`/s/`), and everything else.
 * `pathname` is the full request path including the `/ingest` prefix and any trailing slash.
 */
export function resolveIngestRoute(method: string, pathname: string): IngestRoute | null {
  if (!pathname.startsWith("/ingest/")) return null;
  const path = pathname.slice("/ingest".length);
  if (method === "POST" && POST_PATHS.has(path)) return { upstream: "api", path };
  if (method === "GET" && STATIC_PATH.test(path)) return { upstream: "assets", path };
  return null;
}

/** Request headers that may be forwarded. Everything else (cookie, authorization, x-forwarded-*, ...) is dropped. */
const REQUEST_HEADERS = ["content-type", "content-encoding", "user-agent", "accept"] as const;

export function filterRequestHeaders(incoming: Pick<Headers, "get">): Headers {
  const out = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = incoming.get(name);
    if (value) out.set(name, value);
  }
  return out;
}

/**
 * Response headers that may be returned. `content-encoding` and `content-length` are not passed through:
 * fetch has already decoded the body, so forwarding them would make the browser decode twice. Never `set-cookie`.
 */
const RESPONSE_HEADERS = ["content-type", "cache-control"] as const;

export function filterResponseHeaders(upstream: Pick<Headers, "get">): Headers {
  const out = new Headers();
  for (const name of RESPONSE_HEADERS) {
    const value = upstream.get(name);
    if (value) out.set(name, value);
  }
  if (!out.has("cache-control")) out.set("cache-control", "no-store");
  return out;
}

export type PosthogTarget = { api: string; assets: string };

/**
 * Validates POSTHOG_PROXY_TARGET: an https origin (no credentials, port, path, query) on posthog.com. Returns
 * the API origin and the matching assets origin (`us.i.` -> `us-assets.i.`, `eu.i.` -> `eu-assets.i.`), or null.
 * Unset means the US cloud.
 */
export function parsePosthogTarget(value: string | undefined): PosthogTarget | null {
  let url: URL;
  try {
    url = new URL(value?.trim() || DEFAULT_TARGET);
  } catch {
    return null;
  }
  const hostOk = url.hostname === "posthog.com" || url.hostname.endsWith(".posthog.com");
  const bare = (url.pathname === "/" || url.pathname === "") && !url.search && !url.hash;
  if (url.protocol !== "https:" || !hostOk || url.username || url.password || url.port || !bare) return null;
  const api = url.origin;
  return { api, assets: api.replace("://us.i.", "://us-assets.i.").replace("://eu.i.", "://eu-assets.i.") };
}

export class BodyTooLargeError extends Error {
  constructor() {
    super("Request body too large.");
    this.name = "BodyTooLargeError";
  }
}

/** Reads a request body, throwing BodyTooLargeError as soon as the declared or actual size exceeds `max` bytes. */
export async function readBodyCapped(request: Pick<Request, "headers" | "body">, max: number): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > max) throw new BodyTooLargeError();
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      throw new BodyTooLargeError();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}
