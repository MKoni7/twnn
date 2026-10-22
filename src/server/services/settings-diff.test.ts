import { describe, expect, it } from "vitest";
import { diffSettings } from "./settings-diff";

describe("diffSettings", () => {
  it("reports changed, added and removed leaves", () => {
    const before = { fx: { rate: 0.245 }, tiers: [{ from: 0, profit: 3 }, { from: 15, profit: 5 }], note: "a" };
    const after = { fx: { rate: 0.25 }, tiers: [{ from: 0, profit: 3 }], extra: true, note: "a" };
    expect(diffSettings(before, after)).toEqual([
      { path: "extra", before: undefined, after: true },
      { path: "fx.rate", before: 0.245, after: 0.25 },
      { path: "tiers[1].from", before: 15, after: undefined },
      { path: "tiers[1].profit", before: 5, after: undefined },
    ]);
  });
  it("is empty for equal documents", () => {
    expect(diffSettings({ a: { b: [1, 2] } }, { a: { b: [1, 2] } })).toEqual([]);
  });
});
