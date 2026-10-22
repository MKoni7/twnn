// Writes .env.local for local development and CI from the running Supabase local stack.
// Usage: node scripts/local-env.mjs   (after `pnpm db:start`)
// Existing keys in .env.local are kept unless they are Supabase-derived; values are never printed.
import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const raw = execSync("pnpm exec supabase status -o env", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const status = Object.fromEntries(
  raw
    .split(/\r?\n/)
    .map((l) => l.match(/^([A-Z_]+)="?(.*?)"?$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
const need = (...keys) => {
  for (const k of keys) if (status[k]) return status[k];
  throw new Error(`supabase status did not report any of: ${keys.join(", ")}`);
};

// Supabase-derived values are always refreshed.
const derived = {
  DATABASE_URL: need("DB_URL"),
  SUPABASE_URL: need("API_URL"),
  SUPABASE_ANON_KEY: need("ANON_KEY", "PUBLISHABLE_KEY"),
  SUPABASE_SERVICE_ROLE_KEY: need("SERVICE_ROLE_KEY", "SECRET_KEY"),
};

// Local defaults, written only when missing. Turnstile values are Cloudflare's published
// always-pass test keys (https://developers.cloudflare.com/turnstile/troubleshooting/testing/).
const defaults = {
  APP_ENV: "local",
  APP_BASE_URL: "http://localhost:3000",
  SEED_ADMIN_EMAIL: "admin@example.test",
  SEED_ADMIN_PASSWORD: randomBytes(18).toString("base64url"),
  LOCAL_STORAGE_DIR: ".local-storage",
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
  TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
  EMAIL_FROM: "orders@example.test",
  EMAIL_REPLY_TO: "support@example.test",
  CRON_SECRET: randomBytes(24).toString("base64url"),
  TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
};

const path = ".env.local";
const current = existsSync(path)
  ? Object.fromEntries(
      readFileSync(path, "utf8")
        .split(/\r?\n/)
        .map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/))
        .filter(Boolean)
        .map((m) => [m[1], m[2]]),
    )
  : {};

const merged = { ...defaults, ...current, ...derived };
writeFileSync(path, Object.entries(merged).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
console.log(`Wrote ${path} (${Object.keys(merged).length} keys: ${Object.keys(merged).join(", ")})`);
