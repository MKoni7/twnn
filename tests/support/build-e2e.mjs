// Builds the app the way the E2E suite expects (docs/TESTING.md proposal): PostHog is enabled with a FAKE project
// key so analytics payloads can be captured in the browser. NEXT_PUBLIC_* values are inlined at build time, so the
// key must be set here and not at `next start`. Nothing reaches PostHog: playwright.config.ts starts the server with
// an invalid POSTHOG_PROXY_TARGET (the /ingest route handler then answers 404) and the analytics specs fulfil
// /ingest requests in the browser.
import { spawnSync } from "node:child_process";

const env = {
  ...process.env,
  NEXT_PUBLIC_POSTHOG_KEY: "phc_e2e_fake",
  NEXT_PUBLIC_POSTHOG_HOST: "/ingest", // explicit: process env wins over .env.local, and the app default is the same path
};
const r = spawnSync("pnpm", ["exec", "next", "build"], { stdio: "inherit", env, shell: true });
process.exit(r.status ?? 1);
