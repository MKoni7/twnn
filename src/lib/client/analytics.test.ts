import { z } from "zod";
import { describe, expect, it, vi } from "vitest";
import { sanitizeEvent, sanitizeProperties, stripSensitiveParams } from "./analytics";

const SYSTEM = {
  token: "phc_publicprojectkey",
  distinct_id: "0190-anon",
  $lib: "web",
  $lib_version: "1.438.13",
  $insert_id: "abc123",
  $time: 1_700_000_000.5,
};

describe("analytics sanitizing", () => {
  it("switches zod to jitless on import so no CSP-violating Function probe runs (D-D26)", () => {
    expect(z.config().jitless).toBe(true);
  });

  it("strips the t and q params but keeps filter params (D-D29)", () => {
    expect(stripSensitiveParams("/shop?q=red+dress&category=tops&audience=women&size=M&sort=price&price=10-50&verified=1")).toBe(
      "/shop?category=tops&audience=women&size=M&sort=price&price=10-50&verified=1",
    );
    expect(stripSensitiveParams("/shop?q=secret")).toBe("/shop");
    expect(stripSensitiveParams("https://s.test/shop?t=abc&q=my+name&category=tops#top")).toBe("https://s.test/shop?category=tops#top");
    expect(stripSensitiveParams("/shop?%71=secret&%74=tok&category=tops")).toBe("/shop?category=tops");
    expect(stripSensitiveParams("/shop?category=tops&q=a&q=b")).toBe("/shop?category=tops");
    expect(stripSensitiveParams("/shop")).toBe("/shop");
  });

  it("strips the t param but keeps others", () => {
    expect(stripSensitiveParams("/order/1001?t=abc&x=1#h")).toBe("/order/1001?x=1#h");
    expect(stripSensitiveParams("/order/1001?t=abc")).toBe("/order/1001");
  });

  it("keeps schema keys and allowed system keys for known events, drops everything else", () => {
    expect(
      sanitizeProperties(
        { ...SYSTEM, stars: 5, hasImages: true, email: "a@b.co", $current_url: "/x?t=1", $device_id: "d", $session_id: "s", $ip: "1.2.3.4" },
        "review_submitted",
      ),
    ).toEqual({ ...SYSTEM, stars: 5, hasImages: true });
  });

  it("keeps token, distinct_id and t-stripped URLs only for $pageview", () => {
    expect(
      sanitizeProperties(
        {
          ...SYSTEM,
          $current_url: "https://s.test/order/1?t=abc",
          $pathname: "/order/1?t=abc&x=1",
          $referrer: "https://s.test/?t=zzz",
          $initial_referrer: "https://s.test/shop?q=private&category=tops",
          $host: "s.test",
          title: "Order",
          name: "x",
          $screen_width: 100,
        },
        "$pageview",
      ),
    ).toEqual({
      ...SYSTEM,
      $current_url: "https://s.test/order/1",
      $pathname: "/order/1?x=1",
      $referrer: "https://s.test/",
      $initial_referrer: "https://s.test/shop?category=tops",
    });
  });

  it("never lets a non-string URL property through", () => {
    expect(sanitizeProperties({ token: "k", distinct_id: "d", $current_url: { a: 1 } }, "$pageview")).toEqual({ token: "k", distinct_id: "d" });
  });
});

describe("sanitizeEvent (before_send)", () => {
  it("removes $set and $set_once and sanitises properties, keeping uuid/event/timestamp", () => {
    const out = sanitizeEvent({
      uuid: "u1",
      event: "product_viewed",
      timestamp: "2026-01-01T00:00:00Z",
      properties: { ...SYSTEM, productSlug: "x", email: "a@b.co", $set: { email: "a@b.co" }, $set_once: { a: 1 } },
      $set: { email: "a@b.co" },
      $set_once: { initial_referrer: "r" },
    });
    expect(out).toEqual({
      uuid: "u1",
      event: "product_viewed",
      timestamp: "2026-01-01T00:00:00Z",
      properties: { ...SYSTEM, productSlug: "x" },
    });
    expect(out).not.toHaveProperty("$set");
    expect(out).not.toHaveProperty("$set_once");
  });

  it("keeps token and distinct_id on a $pageview so posthog-js can derive api_key", () => {
    const out = sanitizeEvent({
      event: "$pageview",
      properties: { ...SYSTEM, $current_url: "https://s.test/order/1?t=abc", $browser: "Chrome" },
    });
    expect(out?.properties).toEqual({ ...SYSTEM, $current_url: "https://s.test/order/1" });
  });

  it("returns null for a null event", () => {
    expect(sanitizeEvent(null)).toBeNull();
  });
});

describe("initAnalytics", () => {
  it("disables the requests that bypass before_send and token-bearing persisted URL info", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_publicprojectkey");
    vi.stubGlobal("window", { location: { pathname: "/catalog" } });
    const init = vi.fn();
    vi.doMock("posthog-js", () => ({ default: { init } }));
    try {
      const { initAnalytics } = await import("./analytics");
      await initAnalytics();
      expect(init).toHaveBeenCalledTimes(1);
      const config = init.mock.calls[0]![1] as Record<string, unknown>;
      expect(config).toMatchObject({
        api_host: "/ingest",
        persistence: "memory",
        advanced_disable_flags: true,
        mask_personal_data_properties: true,
        custom_personal_data_properties: ["t", "q"],
        save_referrer: false,
        save_campaign_params: false,
      });
      expect(typeof config.before_send).toBe("function");
    } finally {
      vi.doUnmock("posthog-js");
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
