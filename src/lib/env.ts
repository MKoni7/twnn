import "server-only";
import { z } from "zod";
import { parsePosthogTarget } from "./posthog-proxy";

// Validated server environment (docs/SECURITY.md §10). Errors name variables only, never values.

export const APP_ENVS = ["local", "test", "staging", "production"] as const;
export type AppEnv = (typeof APP_ENVS)[number];

const optionalStr = z.string().min(1).optional();
/** 32 random bytes, base64 (generate with `openssl rand -base64 32`). */
const base64Key32 = z
  .string()
  .min(1)
  .refine((v) => /^[A-Za-z0-9+/_-]+={0,2}$/.test(v) && Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64")
  .optional();

const ServerEnvSchema = z.object({
  APP_ENV: z.enum(APP_ENVS),
  DATABASE_URL: z.string().min(1),
  // Server-only: the browser never talks to Supabase (docs/SECURITY.md); these are not NEXT_PUBLIC_.
  SUPABASE_URL: z.url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  APP_BASE_URL: z.url(),

  SUPABASE_SERVICE_ROLE_KEY: optionalStr,
  TURNSTILE_SECRET_KEY: optionalStr,
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: optionalStr,
  CRON_SECRET: optionalStr,
  RESEND_API_KEY: optionalStr,
  EMAIL_FROM: optionalStr,
  EMAIL_REPLY_TO: optionalStr,
  R2_ACCOUNT_ID: optionalStr,
  R2_ACCESS_KEY_ID: optionalStr,
  R2_SECRET_ACCESS_KEY: optionalStr,
  R2_PUBLIC_BUCKET: optionalStr,
  R2_PRIVATE_BUCKET: optionalStr,
  NEXT_PUBLIC_ASSET_BASE_URL: optionalStr,
  SENTRY_DSN: optionalStr,
  NEXT_PUBLIC_SENTRY_DSN: optionalStr,
  SENTRY_AUTH_TOKEN: optionalStr,
  NEXT_PUBLIC_POSTHOG_KEY: optionalStr,
  NEXT_PUBLIC_POSTHOG_HOST: optionalStr,
  /** Anthropic API key for AI name/size suggestions on imports (D-D35). Optional: without it the feature is hidden. */
  ANTHROPIC_API_KEY: optionalStr,
  /** Upstream of the same-origin /ingest proxy: an https origin on posthog.com (default US cloud). */
  POSTHOG_PROXY_TARGET: z
    .string()
    .min(1)
    .refine((v) => parsePosthogTarget(v) !== null, "must be an https origin on posthog.com")
    .optional(),
  TOKEN_HASH_PEPPER: optionalStr,
  /** AES-256-GCM key for order_access_tokens.token_ciphertext (D-D17). */
  TOKEN_ENCRYPTION_KEY: base64Key32,
  /** Version byte written with TOKEN_ENCRYPTION_KEY (1-255, default 1); bump it when rotating the key (D-D22). */
  TOKEN_ENCRYPTION_KEY_VERSION: z.coerce.number().int().min(1).max(255).optional(),
  /** The key before the last rotation (version - 1): still decrypts existing links, never encrypts. */
  TOKEN_ENCRYPTION_KEY_PREVIOUS: base64Key32,
  LOCAL_STORAGE_DIR: optionalStr,
  /** "1" to trust the left-most X-Forwarded-For entry (only behind a proxy that overwrites it). */
  TRUST_PROXY_XFF: optionalStr,
  SEED_ADMIN_EMAIL: optionalStr,
  SEED_ADMIN_PASSWORD: optionalStr,
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

/** Additionally required when APP_ENV is staging or production. */
const REQUIRED_DEPLOYED = [
  "TURNSTILE_SECRET_KEY",
  "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
  "CRON_SECRET",
  "RESEND_API_KEY",
  "EMAIL_FROM",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_PUBLIC_BUCKET",
  "R2_PRIVATE_BUCKET",
  "NEXT_PUBLIC_ASSET_BASE_URL",
  "TOKEN_HASH_PEPPER",
  "TOKEN_ENCRYPTION_KEY",
] as const;

/**
 * Fail-closed APP_ENV (L-1). Explicit value wins. Absent: on Vercel or with NODE_ENV=production it is
 * derived from VERCEL_ENV (production -> production, preview -> staging) or undefined (caller errors);
 * elsewhere (dev, tests) it is "local".
 */
export function deriveAppEnv(source: Record<string, string | undefined>): AppEnv | undefined {
  const explicit = source.APP_ENV?.trim();
  if (explicit) return APP_ENVS.find((e) => e === explicit);
  if (!source.VERCEL && source.NODE_ENV !== "production") return "local";
  if (source.VERCEL_ENV === "production") return "production";
  if (source.VERCEL_ENV === "preview") return "staging";
  return undefined;
}

export class EnvError extends Error {
  constructor(
    readonly missing: string[],
    readonly invalid: string[],
  ) {
    super(
      "Invalid environment configuration." +
        (missing.length ? ` Missing: ${missing.join(", ")}.` : "") +
        (invalid.length ? ` Invalid: ${invalid.join(", ")}.` : ""),
    );
    this.name = "EnvError";
  }
}

/** Pure: validates `source` (empty strings count as unset). Throws EnvError listing variable names only. */
export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(source)) if (typeof v === "string" && v.trim() !== "") cleaned[k] = v;

  if (cleaned.APP_ENV === undefined) {
    const derived = deriveAppEnv(cleaned);
    if (derived) cleaned.APP_ENV = derived;
  }
  const result = ServerEnvSchema.safeParse(cleaned);
  const missing = new Set<string>();
  const invalid = new Set<string>();
  if (!result.success) {
    for (const issue of result.error.issues) {
      const name = String(issue.path[0] ?? "unknown");
      if (cleaned[name] === undefined) missing.add(name);
      else invalid.add(name);
    }
  }
  const appEnv = result.success ? result.data.APP_ENV : APP_ENVS.find((e) => e === cleaned.APP_ENV);
  if (appEnv === "staging" || appEnv === "production") {
    for (const name of REQUIRED_DEPLOYED) if (cleaned[name] === undefined) missing.add(name);
  }
  if (missing.size || invalid.size || !result.success) throw new EnvError([...missing], [...invalid]);
  return result.data;
}

let cached: ServerEnv | undefined;
/** Memoized parse of process.env. */
export function serverEnv(): ServerEnv {
  return (cached ??= parseServerEnv(process.env));
}

/** APP_ENV alone, tolerant of an otherwise invalid environment (for loggers and guards). */
export function appEnv(): AppEnv {
  const derived = deriveAppEnv(process.env);
  if (!derived) throw new EnvError(["APP_ENV"], []);
  return derived;
}

/** Test helper: forget the memoized value. */
export function resetServerEnvCache() {
  cached = undefined;
}
