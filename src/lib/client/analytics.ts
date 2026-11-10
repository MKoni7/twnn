import "./zod-jitless"; // must stay first: see zod-jitless.ts
import { ANALYTICS_EVENT_KEYS } from "@/contracts/analytics-keys";
import { publicEnv } from "./public-env";

// PostHog wiring (docs/ARCHITECTURE.md §11). Storefront only: never initialised on /admin,
// and a no-op without NEXT_PUBLIC_POSTHOG_KEY.

const URL_PROPS = new Set(["$current_url", "$referrer", "$initial_referrer", "$pathname"]);

/**
 * Query params that must never reach analytics: `t` is the order-tracking token, `q` is free-text search
 * (D-D29). Category, audience, size, sort, price and verified filters are fixed vocabularies and stay.
 */
const SENSITIVE_PARAMS = ["t", "q"] as const;

/** Removes the sensitive query params (`t`, `q`) from a URL or path string. Pure. */
export function stripSensitiveParams(value: string): string {
  const q = value.indexOf("?");
  if (q === -1) return value;
  const hashAt = value.indexOf("#", q);
  const params = new URLSearchParams(value.slice(q + 1, hashAt === -1 ? undefined : hashAt));
  for (const name of SENSITIVE_PARAMS) params.delete(name);
  const rest = params.toString();
  return value.slice(0, q) + (rest ? `?${rest}` : "") + (hashAt === -1 ? "" : value.slice(hashAt));
}

/**
 * PostHog system properties that ingestion needs and that carry no PII, private data or tokens of ours
 * (checked against posthog-js 1.438): `token` is the public project key (request `api_key` is derived from
 * the first event's `properties.token`, and posthog-js drops the event if a before_send hook removes it);
 * `distinct_id` is a random anonymous id (persistence is memory, so a fresh one per page load); the rest
 * are library identification and the per-event dedup id / timestamp. Everything else is dropped.
 */
const SYSTEM_PROPS = new Set(["token", "distinct_id", "$lib", "$lib_version", "$insert_id", "$time"]);

/**
 * Builds the properties that may leave the browser. A known event keeps its schema keys; any other event
 * (e.g. $pageview) keeps only URL properties with `t` and `q` stripped. Both also keep the SYSTEM_PROPS allow-list.
 * Every other property is dropped.
 */
export function sanitizeProperties(properties: Record<string, unknown>, eventName?: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of SYSTEM_PROPS) if (key in properties) out[key] = properties[key];
  const keys: readonly string[] | undefined =
    eventName && Object.hasOwn(ANALYTICS_EVENT_KEYS, eventName) ? ANALYTICS_EVENT_KEYS[eventName as keyof typeof ANALYTICS_EVENT_KEYS] : undefined;
  if (keys) {
    for (const key of keys) if (key in properties) out[key] = properties[key];
    return out;
  }
  for (const [key, value] of Object.entries(properties)) {
    if (URL_PROPS.has(key) && typeof value === "string") out[key] = stripSensitiveParams(value);
  }
  return out;
}

/** PostHog `before_send` body: sanitises `properties` and removes the top-level `$set` / `$set_once`. */
export function sanitizeEvent<E extends { event?: string; properties?: Record<string, unknown> }>(event: E | null): E | null {
  if (!event) return null;
  const { $set: _set, $set_once: _setOnce, ...rest } = event as E & { $set?: unknown; $set_once?: unknown };
  void _set;
  void _setOnce;
  return { ...(rest as unknown as E), properties: sanitizeProperties(event.properties ?? {}, event.event) };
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
    // Requests that bypass before_send: /flags (person_properties carry $initial_current_url, so a tracking
    // token `t` in the landing URL would leak) and the remote-config fetch. Both are off; the /ingest proxy
    // does not forward them either (src/lib/posthog-proxy.ts).
    advanced_disable_flags: true,
    // Belt and braces for any persisted/initial URL properties: mask `t` and `q` (free-text search, D-D29), and do not store referrer or
    // campaign info, which is what feeds $initial_person_info / $initial_current_url.
    mask_personal_data_properties: true,
    custom_personal_data_properties: ["t", "q"],
    save_referrer: false,
    save_campaign_params: false,
    // before_send sees the final event payload (including $set / $set_once), unlike sanitize_properties.
    before_send: (event) => sanitizeEvent(event),
  });
}
