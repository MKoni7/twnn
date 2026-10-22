import { describe, expect, it } from "vitest";
import { parseServerEnv } from "@/lib/env";

const MIN = {
  DATABASE_URL: "postgresql://user:SECRETPASS@127.0.0.1:54322/postgres",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key-value-XYZ",
  APP_BASE_URL: "http://localhost:3000",
};

const PROD_ONLY = [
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

const FULL: Record<string, string> = {
  ...MIN,
  APP_ENV: "production",
  TURNSTILE_SECRET_KEY: "ts-secret-value",
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: "ts-site-value",
  CRON_SECRET: "cron-secret-value",
  RESEND_API_KEY: "re_secretvalue",
  EMAIL_FROM: "Shop <orders@example.test>",
  R2_ACCOUNT_ID: "acct",
  R2_ACCESS_KEY_ID: "akid",
  R2_SECRET_ACCESS_KEY: "r2secretvalue",
  R2_PUBLIC_BUCKET: "pub",
  R2_PRIVATE_BUCKET: "priv",
  NEXT_PUBLIC_ASSET_BASE_URL: "https://assets.example.test",
};

function messageOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("expected parseServerEnv to throw");
}

describe("parseServerEnv (M1 AC5)", () => {
  it("accepts a minimal local env and defaults APP_ENV to local", () => {
    const env = parseServerEnv({ ...MIN });
    expect(env.APP_ENV).toBe("local");
  });

  it.each(Object.keys(MIN))("rejects a missing %s and names it", (name) => {
    const src: Record<string, string | undefined> = { ...MIN };
    delete src[name];
    expect(messageOf(() => parseServerEnv(src))).toContain(name);
  });

  it("lists every missing name and never prints values", () => {
    const msg = messageOf(() => parseServerEnv({ DATABASE_URL: MIN.DATABASE_URL }));
    for (const n of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "APP_BASE_URL"]) expect(msg).toContain(n);
    expect(msg).not.toContain("SECRETPASS");
    expect(msg).not.toContain(MIN.DATABASE_URL);
  });

  it("treats empty strings as missing", () => {
    expect(messageOf(() => parseServerEnv({ ...MIN, DATABASE_URL: "" }))).toContain("DATABASE_URL");
  });

  it("rejects an invalid APP_ENV and does not echo a secret value", () => {
    const msg = messageOf(() => parseServerEnv({ ...MIN, APP_ENV: "prod-ish" }));
    expect(msg).toContain("APP_ENV");
    expect(msg).not.toContain("SECRETPASS");
  });

  it("does not leak provided values when another variable is invalid", () => {
    const msg = messageOf(() => parseServerEnv({ ...MIN, APP_BASE_URL: "not a url", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key-value-XYZ" }));
    expect(msg).not.toContain("anon-key-value-XYZ");
    expect(msg).not.toContain("SECRETPASS");
  });

  it.each(["local", "test"])("does not require integration keys when APP_ENV=%s", (appEnv) => {
    expect(() => parseServerEnv({ ...MIN, APP_ENV: appEnv })).not.toThrow();
  });

  it("accepts a complete production env", () => {
    expect(() => parseServerEnv({ ...FULL })).not.toThrow();
    expect(() => parseServerEnv({ ...FULL, APP_ENV: "staging" })).not.toThrow();
  });

  describe.each(["production", "staging"])("APP_ENV=%s", (appEnv) => {
    it.each(PROD_ONLY)("requires %s", (name) => {
      const src: Record<string, string | undefined> = { ...FULL, APP_ENV: appEnv };
      delete src[name];
      expect(messageOf(() => parseServerEnv(src))).toContain(name);
    });

    it("lists all missing integration keys at once without values", () => {
      const msg = messageOf(() => parseServerEnv({ ...MIN, APP_ENV: appEnv }));
      for (const n of PROD_ONLY) expect(msg).toContain(n);
      expect(msg).not.toContain("SECRETPASS");
    });
  });

  it("does not care about NODE_ENV", () => {
    for (const nodeEnv of ["production", "development", "test", undefined]) {
      expect(() => parseServerEnv({ ...MIN, NODE_ENV: nodeEnv })).not.toThrow();
    }
    // NODE_ENV=production must not trigger the production integration requirements.
    expect(parseServerEnv({ ...MIN, NODE_ENV: "production" }).APP_ENV).toBe("local");
    // ...and APP_ENV=production with NODE_ENV=development still does.
    expect(messageOf(() => parseServerEnv({ ...MIN, APP_ENV: "production", NODE_ENV: "development" }))).toContain("CRON_SECRET");
  });

  it("treats optional integrations (Sentry, PostHog, EMAIL_REPLY_TO) as optional", () => {
    expect(() => parseServerEnv({ ...FULL })).not.toThrow();
    const env = parseServerEnv({ ...MIN });
    expect(env).toBeDefined();
  });
});
