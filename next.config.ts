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

const TURNSTILE = "https://challenges.cloudflare.com";

// Header-based CSP (D-D26): nonces would force dynamic rendering, which PPR/cacheComponents rules out.
const csp = [
  "default-src 'self'",
  // 'wasm-unsafe-eval' lets the home 3D model's meshopt decoder compile its WebAssembly; it does not allow JS eval.
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' ${TURNSTILE}${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  ["img-src 'self' data: blob:", originOf(process.env.NEXT_PUBLIC_ASSET_BASE_URL)].filter(Boolean).join(" "),
  "font-src 'self'",
  // blob: is the page's own in-memory URLs: three.js fetches the 3D model's embedded textures through them.
  ["connect-src 'self' blob:", originOf(process.env.NEXT_PUBLIC_POSTHOG_HOST), originOf(process.env.NEXT_PUBLIC_SENTRY_DSN)].filter(Boolean).join(" "),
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
  // PostHog posts to /ingest/e/ (trailing slash); the /ingest route handler needs the path as sent, not a 308.
  skipTrailingSlashRedirect: true,
  experimental: {
    // Vercel restores .next/cache, and the warm Turbopack cache kept compiling the old globals.css through the
    // @tailwindcss/turbopack loader (2026-11-16: live CSS lacked every @utility/@keyframes/token added since).
    turbopackFileSystemCacheForBuild: false,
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
