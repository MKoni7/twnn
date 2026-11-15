import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3100);

// E2E runs against a production build backed by the Supabase local stack. Build it with `pnpm build:e2e`
// (fake PostHog key) so the analytics payload tests in tests/e2e/analytics.spec.ts can run.
export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  // Reduced motion: entrance/scroll animations settle instantly, so assertions and axe see the final UI deterministically.
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", reducedMotion: "reduce" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `pnpm start --port ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // Blank at RUNTIME (the fake key is inlined in the client bundle at build time): the /ingest proxy is then off and
    // answers 404 to everything, so no E2E traffic can be forwarded to the real PostHog even if a spec forgets to
    // intercept it. Analytics specs fulfil /ingest in the browser. Empty strings count as unset (src/lib/env.ts) and
    // override anything in .env.local.
    env: { NEXT_PUBLIC_POSTHOG_KEY: "", POSTHOG_PROXY_TARGET: "" },
  },
});
