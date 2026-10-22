import { describe, expect, it } from "vitest";
import { EngineError } from "@/contracts/engine";
import { makeRng } from "../../../tests/fixtures/handoff-examples";
import {
  assertInt,
  assertNonNegative,
  assertNonNegInt,
  assertPositive,
  assertPositiveInt,
  ceilToStep,
  centsToDollars,
  D,
  dec,
  fenToYuan,
  invalid,
  largestRemainder,
  roundHalfUp,
  str,
  toCentsHalfUp,
  toMinorHalfUp,
  toWholeDollarCentsHalfUp,
} from "./money";

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof EngineError ? e.code : "OTHER";
  }
  return "NONE";
};

describe("dec", () => {
  it("parses decimal strings, numbers and Decimals", () => {
    expect(dec("0.245").toFixed()).toBe("0.245");
    expect(dec(1.0388).toFixed()).toBe("1.0388");
    expect(dec(1e-7).toFixed()).toBe("0.0000001");
    const x = new D(5);
    expect(dec(x)).toBe(x);
  });
  it("rejects malformed strings and non-finite numbers", () => {
    expect(code(() => dec("1e5"))).toBe("INVALID_INPUT");
    expect(code(() => dec(""))).toBe("INVALID_INPUT");
    expect(code(() => dec(Number.NaN))).toBe("INVALID_INPUT");
    expect(code(() => dec(Number.POSITIVE_INFINITY))).toBe("INVALID_INPUT");
  });
  it("does not accumulate float error", () => {
    expect(dec(0.1).plus(dec(0.2)).toFixed()).toBe("0.3");
  });
});

describe("assertions", () => {
  it("assertInt / assertNonNegInt / assertPositiveInt", () => {
    expect(() => assertInt(-3, "x")).not.toThrow();
    expect(code(() => assertInt(1.5, "x"))).toBe("INVALID_INPUT");
    expect(code(() => assertInt(Number.MAX_SAFE_INTEGER + 1, "x"))).toBe("INVALID_INPUT");
    expect(() => assertNonNegInt(0, "x")).not.toThrow();
    expect(code(() => assertNonNegInt(-1, "x"))).toBe("INVALID_INPUT");
    expect(() => assertPositiveInt(1, "x")).not.toThrow();
    expect(code(() => assertPositiveInt(0, "x"))).toBe("INVALID_INPUT");
  });
  it("assertPositive / assertNonNegative", () => {
    expect(() => assertPositive(dec("0.1"), "x")).not.toThrow();
    expect(code(() => assertPositive(dec("0"), "x"))).toBe("INVALID_INPUT");
    expect(() => assertNonNegative(dec("0"), "x")).not.toThrow();
    expect(code(() => assertNonNegative(dec("-0.1"), "x"))).toBe("INVALID_INPUT");
  });
  it("invalid always throws INVALID_INPUT", () => {
    expect(code(() => invalid("boom"))).toBe("INVALID_INPUT");
  });
});

describe("string and rounding helpers", () => {
  it("str never uses exponent notation and normalises zero", () => {
    expect(str(new D("1e-9"))).toBe("0.000000001");
    expect(str(new D("1e21"))).toBe("1000000000000000000000");
    expect(str(new D("-0"))).toBe("0");
    expect(str(new D("-1.5"))).toBe("-1.5");
  });
  it("roundHalfUp rounds ties away from zero", () => {
    expect(roundHalfUp(new D("2.5")).toFixed()).toBe("3");
    expect(roundHalfUp(new D("2.4999")).toFixed()).toBe("2");
    expect(roundHalfUp(new D("-2.5")).toFixed()).toBe("-3");
  });
  it("cents/fen conversions are exact", () => {
    expect(centsToDollars(14395).toFixed()).toBe("143.95");
    expect(fenToYuan(13500).toFixed()).toBe("135");
    expect(fenToYuan(1).toFixed()).toBe("0.01");
  });
  it("toCentsHalfUp: 33.075 -> 3308 and exact cents unchanged", () => {
    expect(toCentsHalfUp(dec("33.075"))).toBe(3308);
    expect(toCentsHalfUp(dec("33.074999"))).toBe(3307);
    expect(toCentsHalfUp(dec("33.07"))).toBe(3307);
    expect(toCentsHalfUp(dec("0.005"))).toBe(1);
    expect(toMinorHalfUp(dec("-0.001"))).toBe(0);
    expect(Object.is(toMinorHalfUp(dec("-0.001")), 0)).toBe(true);
  });
  it("toWholeDollarCentsHalfUp is half-up to whole dollars (D-25)", () => {
    expect(toWholeDollarCentsHalfUp(dec("10.95"))).toBe(1100);
    expect(toWholeDollarCentsHalfUp(dec("10.5"))).toBe(1100);
    expect(toWholeDollarCentsHalfUp(dec("10.49"))).toBe(1000);
    expect(toWholeDollarCentsHalfUp(dec("-0.2"))).toBe(0);
  });
  it("ceilToStep rounds up and leaves exact multiples unchanged", () => {
    expect(ceilToStep(dec("20.01"), dec("5")).toFixed()).toBe("25");
    expect(ceilToStep(dec("25"), dec("5")).toFixed()).toBe("25");
    expect(ceilToStep(dec("0"), dec("5")).toFixed()).toBe("0");
    expect(ceilToStep(dec("19.01"), dec("1")).toFixed()).toBe("20");
  });
});

describe("largestRemainder", () => {
  it("splits evenly and by weight", () => {
    expect(largestRemainder(10, [new D(1), new D(1)])).toEqual([5, 5]);
    expect(largestRemainder(100, [new D(1), new D(3)])).toEqual([25, 75]);
    expect(largestRemainder(0, [new D(1), new D(3)])).toEqual([0, 0]);
  });
  it("gives leftover units to the largest remainders", () => {
    // 10 * [1,2,7]/10 exact; 10 over [1,1,1] -> 4,3,3 (tie -> earlier index)
    expect(largestRemainder(10, [new D(1), new D(1), new D(1)])).toEqual([4, 3, 3]);
    // 5 over [3,3,4]/10: quotas 1.5,1.5,2.0 -> floor 1,1,2 leftover 1 -> earlier of the tied .5s
    expect(largestRemainder(5, [new D(3), new D(3), new D(4)])).toEqual([2, 1, 2]);
    // 7 over [1,5]/6: quotas 1.1666, 5.8333 -> floors 1,5 leftover 1 -> second
    expect(largestRemainder(7, [new D(1), new D(5)])).toEqual([1, 6]);
  });
  it("zero-weight entries receive nothing", () => {
    expect(largestRemainder(7, [new D(0), new D(1), new D(0), new D(1)])).toEqual([0, 4, 0, 3]);
  });
  it("throws EMPTY_ALLOCATION on no weights / all-zero weights", () => {
    expect(code(() => largestRemainder(5, []))).toBe("EMPTY_ALLOCATION");
    expect(code(() => largestRemainder(5, [new D(0), new D(0)]))).toBe("EMPTY_ALLOCATION");
  });
  it("rejects invalid totals and weights", () => {
    expect(code(() => largestRemainder(-1, [new D(1)]))).toBe("INVALID_INPUT");
    expect(code(() => largestRemainder(1.5, [new D(1)]))).toBe("INVALID_INPUT");
    expect(code(() => largestRemainder(5, [new D(-1), new D(3)]))).toBe("INVALID_INPUT");
    expect(code(() => largestRemainder(5, [new D("1.5"), new D(3)]))).toBe("INVALID_INPUT");
  });
  it("property: sums exactly, non-negative, within 1 of the exact quota (500 seeded cases)", () => {
    const rng = makeRng(20240601);
    for (let i = 0; i < 500; i++) {
      const n = rng.int(1, 12);
      const weights: number[] = Array.from({ length: n }, () => (rng.int(0, 4) === 0 ? 0 : rng.int(1, 500000)));
      if (weights.reduce((a, b) => a + b, 0) === 0) weights[0] = 1;
      const total = rng.int(0, 1_000_000);
      const result = largestRemainder(total, weights.map((w) => new D(w)));
      expect(result.reduce((a, b) => a + b, 0)).toBe(total);
      const sum = weights.reduce((a, b) => a + b, 0);
      result.forEach((r, idx) => {
        expect(r).toBeGreaterThanOrEqual(0);
        const quota = new D(total).times(weights[idx]!).div(sum);
        expect(new D(r).minus(quota).abs().lt(1)).toBe(true);
        if (weights[idx] === 0) expect(r).toBe(0);
      });
    }
  });
});
