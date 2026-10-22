// Client-safe public environment. Only static `process.env.NEXT_PUBLIC_*` references
// (required for build-time inlining); never add secrets here.

export const publicEnv = {
  turnstileSiteKey: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
  assetBaseUrl: process.env.NEXT_PUBLIC_ASSET_BASE_URL,
  sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  posthogKey: process.env.NEXT_PUBLIC_POSTHOG_KEY,
  posthogHost: process.env.NEXT_PUBLIC_POSTHOG_HOST,
} as const;
