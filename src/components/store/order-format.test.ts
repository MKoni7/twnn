import { describe, expect, it } from "vitest";
import { formatUtc, safeCarrierUrl } from "./order-format";

describe("order-format", () => {
  it("formats timestamps in UTC", () => {
    expect(formatUtc("2026-10-28T15:00:00.000Z")).toContain("UTC");
    expect(formatUtc("garbage")).toBe("");
  });
  it("allows only https carrier links", () => {
    expect(safeCarrierUrl("https://carrier.example/t/1")).toBe("https://carrier.example/t/1");
    expect(safeCarrierUrl("http://x.test")).toBeNull();
    expect(safeCarrierUrl("javascript:alert(1)")).toBeNull();
    expect(safeCarrierUrl(null)).toBeNull();
  });
});
