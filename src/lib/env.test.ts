import { describe, expect, it } from "vitest";
import { EnvError, parseServerEnv } from "./env";

const base = {
  DATABASE_URL: "postgresql://u:p@127.0.0.1:54322/postgres",
  SUPABASE_URL: "http://127.0.0.1:54321",
  SUPABASE_ANON_KEY: "anon",
  APP_BASE_URL: "http://localhost:3000",
};

describe("parseServerEnv", () => {
  it("accepts the minimal local environment and defaults APP_ENV", () => {
    expect(parseServerEnv(base).APP_ENV).toBe("local");
  });

  it("treats empty strings as unset and names only missing variables", () => {
    try {
      parseServerEnv({ ...base, DATABASE_URL: "", APP_BASE_URL: undefined });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(EnvError);
      expect((e as EnvError).missing.sort()).toEqual(["APP_BASE_URL", "DATABASE_URL"]);
    }
  });

  it("accepts a posthog.com POSTHOG_PROXY_TARGET and rejects any other host or scheme", () => {
    expect(parseServerEnv({ ...base, POSTHOG_PROXY_TARGET: "https://eu.i.posthog.com" }).POSTHOG_PROXY_TARGET).toBe("https://eu.i.posthog.com");
    expect(() => parseServerEnv({ ...base, POSTHOG_PROXY_TARGET: "https://evil.example" })).toThrow(/POSTHOG_PROXY_TARGET/);
    expect(() => parseServerEnv({ ...base, POSTHOG_PROXY_TARGET: "http://us.i.posthog.com" })).toThrow(/POSTHOG_PROXY_TARGET/);
  });

  it("never leaks values in the message", () => {
    expect(() => parseServerEnv({ ...base, APP_BASE_URL: "not a url secret-value" })).toThrow(/APP_BASE_URL/);
    try {
      parseServerEnv({ ...base, APP_BASE_URL: "not a url secret-value" });
    } catch (e) {
      expect((e as Error).message).not.toContain("secret-value");
    }
  });

  it("requires deployed-environment secrets in staging and production only", () => {
    expect(() => parseServerEnv({ ...base, APP_ENV: "production" })).toThrow(/RESEND_API_KEY/);
    expect(() => parseServerEnv({ ...base, APP_ENV: "staging" })).toThrow(EnvError);
    expect(() => parseServerEnv({ ...base, APP_ENV: "test" })).not.toThrow();
  });

  it("rejects an unknown APP_ENV", () => {
    expect(() => parseServerEnv({ ...base, APP_ENV: "prod" })).toThrow(/APP_ENV/);
  });
});
