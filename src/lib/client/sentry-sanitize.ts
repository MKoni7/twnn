// Shared Sentry event scrubber (docs/ARCHITECTURE.md §10): no query strings (tracking tokens), cookies,
// request bodies, auth headers, or email/phone patterns. Client-safe, no imports.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /\+?\d[\d\s().-]{8,}\d/g;

const scrubText = (s: string) => s.replace(EMAIL, "[email]").replace(PHONE, "[phone]");
const stripQuery = (u: string) => u.replace(/\?[^#\s]*/g, "");

function scrubDeep(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return scrubText(stripQuery(value));
  if (depth > 8 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubDeep(v, depth + 1)]));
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
  return event;
}
