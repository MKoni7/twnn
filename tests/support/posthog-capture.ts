import { gunzipSync } from "node:zlib";
import type { Page } from "@playwright/test";

// Captures what posthog-js sends from the browser. Used by tests/e2e/analytics.spec.ts (M7 AC3).
// Everything under /ingest is fulfilled locally, and any attempt to reach a real posthog.com host is blocked
// and recorded, so these tests never put traffic on the real service.

export const E2E_POSTHOG_KEY = "phc_e2e_fake";

export type PhEvent = { event?: string; properties?: Record<string, unknown>; [k: string]: unknown };
export type IngestRequest = {
  url: string;
  path: string;
  method: string;
  /** Decoded body text ("" when none). */
  text: string;
  /** Parsed JSON body when it is JSON (after gunzip / base64 decoding). */
  json: unknown;
  /** Events found in the body (batch array, `{batch: []}` or a single event object). */
  events: PhEvent[];
};

/** posthog-js bodies are gzip, `data=<base64 json>` or plain JSON depending on version/transport. */
export function decodeBody(buf: Buffer | null, url: string): { text: string; json: unknown; events: PhEvent[] } {
  if (!buf || buf.length === 0) return { text: "", json: undefined, events: [] };
  let bytes = buf;
  if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes);
  let text = bytes.toString("utf8");
  if (/^data=/.test(text)) {
    const raw = decodeURIComponent(text.slice(5).replace(/\+/g, " "));
    try {
      text = Buffer.from(raw, "base64").toString("utf8");
    } catch {
      text = raw;
    }
  } else if (new URL(url).searchParams.get("compression") === "base64" && !text.trim().startsWith("{") && !text.trim().startsWith("[")) {
    text = Buffer.from(text, "base64").toString("utf8");
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  let events: PhEvent[] = [];
  if (Array.isArray(json)) events = json as PhEvent[];
  else if (json && typeof json === "object") {
    const o = json as { batch?: unknown; event?: unknown };
    if (Array.isArray(o.batch)) events = o.batch as PhEvent[];
    else if (typeof o.event === "string") events = [o as PhEvent];
  }
  return { text, json, events };
}

export type IngestCapture = {
  requests: IngestRequest[];
  /** Requests that tried to reach a real PostHog host (must stay empty). */
  escaped: string[];
  events: () => PhEvent[];
  names: () => string[];
};

export async function captureIngest(page: Page): Promise<IngestCapture> {
  const requests: IngestRequest[] = [];
  const escaped: string[] = [];
  // posthog-js treats navigator.webdriver (set under automation) as a bot and drops every event. Real visitors are
  // not automated, so present a normal browser to it; the assertions then see exactly what a visitor would send.
  // Headless Chromium also advertises a "HeadlessChrome" client-hint brand, which it treats the same way.
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false, configurable: true });
    Object.defineProperty(Navigator.prototype, "userAgentData", {
      configurable: true,
      get: () => ({ brands: [{ brand: "Chromium", version: "156" }, { brand: "Google Chrome", version: "156" }], mobile: false, platform: "Windows", getHighEntropyValues: async () => ({}) }),
    });
  });
  await page.route(/(^|\.)posthog\.com(:\d+)?\//, (route) => {
    escaped.push(route.request().url());
    return route.abort();
  });
  await page.route(
    (url) => url.pathname === "/ingest" || url.pathname.startsWith("/ingest/"),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const body = decodeBody(req.postDataBuffer(), req.url());
      requests.push({ url: req.url(), path: url.pathname, method: req.method(), ...body });
      if (req.method() === "GET" && /\.js$/.test(url.pathname)) return route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
      if (/^\/ingest\/flags\b/.test(url.pathname)) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ featureFlags: {}, flags: {} }) });
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: 1 }) });
    },
  );
  return {
    requests,
    escaped,
    events: () => requests.flatMap((r) => r.events),
    names: () => requests.flatMap((r) => r.events).map((e) => e.event ?? ""),
  };
}
