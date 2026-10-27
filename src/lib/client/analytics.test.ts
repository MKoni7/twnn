import { describe, expect, it } from "vitest";
import { sanitizeEvent, sanitizeProperties, stripTokenParam } from "./analytics";

const SYSTEM = {
  token: "phc_publicprojectkey",
  distinct_id: "0190-anon",
  $lib: "web",
  $lib_version: "1.438.13",
  $insert_id: "abc123",
  $time: 1_700_000_000.5,
};

describe("analytics sanitizing", () => {
  it("strips the t param but keeps others", () => {
    expect(stripTokenParam("/order/1001?t=abc&x=1#h")).toBe("/order/1001?x=1#h");
    expect(stripTokenParam("/order/1001?t=abc")).toBe("/order/1001");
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
