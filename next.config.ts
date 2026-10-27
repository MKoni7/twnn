import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

/** Origin of an optional URL env var, or undefined when unset/invalid. */
function originOf(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value).origin;
  } catch {
    return undefined;
  }
}

// PostHog goes through the same-origin /ingest proxy unless NEXT_PUBLIC_POSTHOG_HOST points elsewhere.
const POSTHOG_INGEST = process.env.POSTHOG_PROXY_TARGET || "https://us.i.posthog.com";
const POSTHOG_ASSETS = POSTHOG_INGEST.replace("://us.i.", "://us-assets.i.").replace("://eu.i.", "://eu-assets.i.");
const TURNSTILE = "https://challenges.cloudflare.com";

// Header-based CSP (D-D26): nonces would force dynamic rendering, which PPR/cacheComponents rules out.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' ${TURNSTILE}${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  ["img-src 'self' data: blob:", originOf(process.env.NEXT_PUBLIC_ASSET_BASE_URL)].filter(Boolean).join(" "),
  "font-src 'self'",
  ["connect-src 'self'", originOf(process.env.NEXT_PUBLIC_POSTHOG_HOST), originOf(process.env.NEXT_PUBLIC_SENTRY_DSN)].filter(Boolean).join(" "),
  `frame-src ${TURNSTILE}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

// Baseline security headers (docs/SECURITY.md §8); tracking routes get stricter overrides.
const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  // PostHog's /ingest endpoints use trailing slashes; keep them as sent.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: "/ingest/static/:path*", destination: `${POSTHOG_ASSETS}/static/:path*` },
      { source: "/ingest/:path*", destination: `${POSTHOG_INGEST}/:path*` },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        // Tokenized order tracking (docs/SECURITY.md §4).
        source: "/order/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: "/admin/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
};

export default nextConfig;
