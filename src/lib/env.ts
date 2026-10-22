import "server-only";
import { z } from "zod";

// Validated server environment (docs/SECURITY.md §10). Errors name variables only, never values.

export const APP_ENVS = ["local", "test", "staging", "production"] as const;
export type AppEnv = (typeof APP_ENVS)[number];

const optionalStr = z.string().min(1).optional();

const ServerEnvSchema = z.object({
  APP_ENV: z.enum(APP_ENVS).default("local"),
  DATABASE_URL: z.string().min(1),
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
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
  TOKEN_HASH_PEPPER: optionalStr,
  LOCAL_STORAGE_DIR: optionalStr,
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
] as const;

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
  return APP_ENVS.find((e) => e === process.env.APP_ENV) ?? "local";
}

/** Test helper: forget the memoized value. */
export function resetServerEnvCache() {
  cached = undefined;
}
