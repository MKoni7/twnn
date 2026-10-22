// Shared Sentry event scrubber (docs/ARCHITECTURE.md §10): no query strings (tracking tokens), cookies,
// request bodies, auth headers, or email/phone patterns. Client-safe, no imports.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /\+?\d[\d\s().-]{8,}\d/g;

// Tracking tokens (`t=<20+ url-safe chars>`) are redacted wherever they appear, not just in URLs.
const TOKEN_PARAM = new RegExp(String.raw`([?&]|\b)t=[A-Za-z0-9_-]{20,}`, "g");

const scrubText = (s: string) => s.replace(TOKEN_PARAM, "$1t=[redacted]").replace(EMAIL, "[email]").replace(PHONE, "[phone]");
const SENSITIVE_KEY = /token|authorization|cookie|password|secret|api[-_]?key|email|phone|session/i;
const stripQuery = (u: string) => u.replace(/\?[^#\s]*/g, "");

function scrubDeep(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return scrubText(stripQuery(value));
  if (depth > 8 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, SENSITIVE_KEY.test(k) ? "[redacted]" : scrubDeep(v, depth + 1)]),
  );
}

type SentryLike = {
  request?: { url?: string; query_string?: unknown; cookies?: unknown; data?: unknown; headers?: Record<string, string> };
  user?: unknown;
  message?: string;
  exception?: unknown;
  breadcrumbs?: unknown;
  [key: string]: unknown;
};

export function sanitizeSentryEvent<T extends object>(event: T): T {
  const e = event as unknown as SentryLike;
  if (e.request) {
    delete e.request.cookies;
    delete e.request.data;
    delete e.request.query_string;
    if (e.request.url) e.request.url = stripQuery(e.request.url);
    if (e.request.headers) {
      for (const h of Object.keys(e.request.headers)) {
        if (/^(cookie|authorization|x-forwarded-for|x-real-ip|referer)$/i.test(h)) delete e.request.headers[h];
      }
    }
  }
  delete e.user;
  if (e.message) e.message = scrubText(stripQuery(e.message));
  if (e.exception) e.exception = scrubDeep(e.exception);
  if (e.breadcrumbs) e.breadcrumbs = scrubDeep(e.breadcrumbs);
  for (const key of ["extra", "contexts", "tags", "spans", "transaction", "server_name"] as const) {
    if (e[key] !== undefined) e[key] = scrubDeep(e[key]);
  }
  return event;
}
