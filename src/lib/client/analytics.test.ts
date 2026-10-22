import { describe, expect, it } from "vitest";
import { sanitizeProperties, stripTokenParam } from "./analytics";

describe("analytics sanitizing", () => {
  it("strips the t param but keeps others", () => {
    expect(stripTokenParam("/order/1001?t=abc&x=1#h")).toBe("/order/1001?x=1#h");
    expect(stripTokenParam("/order/1001?t=abc")).toBe("/order/1001");
  });

  it("keeps only schema keys for known events", () => {
    expect(sanitizeProperties({ stars: 5, hasImages: true, email: "a@b.co", $current_url: "/x?t=1" }, "review_submitted")).toEqual({
      stars: 5,
      hasImages: true,
    });
  });

  it("keeps only token-free URL properties for other events", () => {
    expect(sanitizeProperties({ $current_url: "https://s.test/order/1?t=abc", name: "x" }, "$pageview")).toEqual({
      $current_url: "https://s.test/order/1",
    });
  });
});
