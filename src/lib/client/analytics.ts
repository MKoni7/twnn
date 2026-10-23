import { ANALYTICS_EVENTS, type AnalyticsEventName } from "@/contracts/analytics";
import { publicEnv } from "./public-env";

// PostHog wiring (docs/ARCHITECTURE.md §11). Storefront only: never initialised on /admin,
// and a no-op without NEXT_PUBLIC_POSTHOG_KEY.

const URL_PROPS = new Set(["$current_url", "$referrer", "$initial_referrer", "$pathname"]);

/** Removes the tracking-token query param `t` from a URL or path string. */
export function stripTokenParam(value: string): string {
  const q = value.indexOf("?");
  if (q === -1) return value;
  const hashAt = value.indexOf("#", q);
  const params = new URLSearchParams(value.slice(q + 1, hashAt === -1 ? undefined : hashAt));
  params.delete("t");
  const rest = params.toString();
  return value.slice(0, q) + (rest ? `?${rest}` : "") + (hashAt === -1 ? "" : value.slice(hashAt));
}

/**
 * PostHog `sanitize_properties`: for a known event keeps only keys in its schema; for anything else
 * (e.g. $pageview) keeps only URL properties with `t` stripped. Unknown properties are dropped.
 */
export function sanitizeProperties(properties: Record<string, unknown>, eventName?: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const schema = eventName && eventName in ANALYTICS_EVENTS ? ANALYTICS_EVENTS[eventName as AnalyticsEventName] : undefined;
  if (schema) {
    for (const key of Object.keys(schema.shape)) if (key in properties) out[key] = properties[key];
    return out;
  }
  for (const [key, value] of Object.entries(properties)) {
    if (URL_PROPS.has(key) && typeof value === "string") out[key] = stripTokenParam(value);
  }
  return out;
}

let started = false;

export async function initAnalytics(): Promise<void> {
  const key = publicEnv.posthogKey;
  if (!key || started || typeof window === "undefined") return;
  if (window.location.pathname.startsWith("/admin")) return;
  started = true;
  const { default: posthog } = await import("posthog-js");
  posthog.init(key, {
    api_host: publicEnv.posthogHost ?? "/ingest",
    persistence: "memory", // cookieless until consent is decided (D-O6)
    autocapture: false,
    capture_pageview: true,
    disable_session_recording: true,
    // before_send sees the final event payload (including $set / $set_once), unlike sanitize_properties.
    before_send: (event) => {
      if (!event) return null;
      return { ...event, properties: sanitizeProperties(event.properties ?? {}, event.event) as typeof event.properties, $set: undefined, $set_once: undefined };
    },
  });
}
