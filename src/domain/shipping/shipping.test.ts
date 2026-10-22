import { describe, expect, it } from "vitest";
import { EngineError } from "@/contracts/engine";
import { cents, decimalString, grams, rate } from "@/contracts/money";
import { DEFAULT_SETTINGS } from "@/contracts/settings";
import { LOGISTICS_TABLE, MIXED_ORDER_LINES, PRIORITY, VOLUMETRIC } from "../../../tests/fixtures/handoff-examples";
import {
  priorityShippingCharge,
  resolveUnitWeight,
  standaloneEstimate,
  standardLogisticsEstimate,
  volumetricWeight,
} from "./shipping";

const S = DEFAULT_SETTINGS.shipping;
const g = grams;
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof EngineError ? e.code : "OTHER";
  }
  return "NONE";
};

describe("resolveUnitWeight (§35, §37)", () => {
  const all = { actualWarehouseG: g(1), variantOverrideG: g(2), productEstimatedG: g(3), categoryDefaultG: g(4) };
  it("precedence: actual > variant > product > category", () => {
    expect(resolveUnitWeight(all)).toEqual({ ok: true, grams: 1, source: "actual" });
    expect(resolveUnitWeight({ ...all, actualWarehouseG: null })).toEqual({ ok: true, grams: 2, source: "variant" });
    expect(resolveUnitWeight({ ...all, actualWarehouseG: null, variantOverrideG: null })).toEqual({ ok: true, grams: 3, source: "product" });
    expect(resolveUnitWeight({ actualWarehouseG: null, variantOverrideG: null, productEstimatedG: null, categoryDefaultG: g(4) })).toEqual({
      ok: true,
      grams: 4,
      source: "category",
    });
  });
  it("no automatic warehouse-to-final discount: actual weight is returned untouched", () => {
    expect(resolveUnitWeight({ ...all, actualWarehouseG: g(1685) })).toMatchObject({ grams: 1685 });
  });
  it("provisional defaults resolve from category (T-shirt 365, hoodie 830, shoes 1320)", () => {
    for (const w of Object.values(S.defaultWeightsG)) {
      expect(
        resolveUnitWeight({ actualWarehouseG: null, variantOverrideG: null, productEstimatedG: null, categoryDefaultG: g(w) }),
      ).toEqual({ ok: true, grams: w, source: "category" });
    }
  });
  it("all missing -> WEIGHT_MISSING", () => {
    expect(
      resolveUnitWeight({ actualWarehouseG: null, variantOverrideG: null, productEstimatedG: null, categoryDefaultG: null }),
    ).toEqual({ ok: false, issue: "WEIGHT_MISSING" });
  });
  it("a recorded 0 g is a value, not missing; non-integer weights throw", () => {
    expect(resolveUnitWeight({ ...all, actualWarehouseG: g(0) })).toEqual({ ok: true, grams: 0, source: "actual" });
    expect(code(() => resolveUnitWeight({ ...all, actualWarehouseG: 1.5 as ReturnType<typeof g> }))).toBe("INVALID_INPUT");
  });
});

describe("standardLogisticsEstimate (§33, D-25)", () => {
  for (const row of LOGISTICS_TABLE) {
    it(`${row.name}: raw ${row.rawCad} -> $${row.estimateCents / 100}`, () => {
      const r = standardLogisticsEstimate({ lines: [{ unitWeightG: g(row.weightG), quantity: 1 }], shipping: S });
      expect(r.estimateCents).toBe(row.estimateCents);
      expect(r.rawCad).toBe(row.rawCad);
      expect(r.totalWeightG).toBe(row.weightG);
      expect(r.minimumApplied).toBe(row.minimumApplied);
    });
  }
  it("2.0 kg mixed order -> $60, minimum not applied", () => {
    const r = standardLogisticsEstimate({
      lines: MIXED_ORDER_LINES.map((l) => ({ unitWeightG: g(l.unitWeightG), quantity: l.quantity })),
      shipping: S,
    });
    expect(r).toMatchObject({ estimateCents: 6000, totalWeightG: 2000, minimumApplied: false });
  });
  it("the $10 minimum is applied once per order, not per line", () => {
    // 3 x 100 g: each line alone would hit the $10 minimum ($30 total); together 0.3 kg = $9 -> one minimum
    const three = standardLogisticsEstimate({ lines: [100, 100, 100].map((w) => ({ unitWeightG: g(w), quantity: 1 })), shipping: S });
    expect(three).toMatchObject({ estimateCents: 1000, minimumApplied: true });
    // 4 x 100 g = 0.4 kg = $12 (per-line minimum would give $40)
    const four = standardLogisticsEstimate({ lines: [{ unitWeightG: g(100), quantity: 4 }], shipping: S });
    expect(four).toMatchObject({ estimateCents: 1200, minimumApplied: false });
    const fourLines = standardLogisticsEstimate({ lines: Array(4).fill({ unitWeightG: g(100), quantity: 1 }), shipping: S });
    expect(fourLines.estimateCents).toBe(1200);
  });
  it("quantity multiplies weight", () => {
    const r = standardLogisticsEstimate({ lines: [{ unitWeightG: g(365), quantity: 2 }], shipping: S });
    expect(r.totalWeightG).toBe(730);
    expect(r.rawCad).toBe("21.9");
    expect(r.estimateCents).toBe(2200);
  });
  it("rounds half-up to whole dollars (10.50 -> 11, 10.49 -> 10 with a custom rate)", () => {
    const shipping = { standardRateCadPerKg: 30, standardMinimumCad: 0 };
    expect(standardLogisticsEstimate({ lines: [{ unitWeightG: g(350), quantity: 1 }], shipping }).estimateCents).toBe(1100);
    expect(standardLogisticsEstimate({ lines: [{ unitWeightG: g(349), quantity: 1 }], shipping }).estimateCents).toBe(1000);
  });
  it("raw exactly equal to the minimum is not 'minimum applied'", () => {
    const r = standardLogisticsEstimate({ lines: [{ unitWeightG: g(1000), quantity: 1 }], shipping: { standardRateCadPerKg: 10, standardMinimumCad: 10 } });
    expect(r).toMatchObject({ estimateCents: 1000, minimumApplied: false });
  });
  it("zero-weight lines fall to the minimum", () => {
    expect(standardLogisticsEstimate({ lines: [{ unitWeightG: g(0), quantity: 1 }], shipping: S }).estimateCents).toBe(1000);
  });
  it("rejects empty lines, bad quantity and bad settings", () => {
    expect(code(() => standardLogisticsEstimate({ lines: [], shipping: S }))).toBe("INVALID_INPUT");
    expect(code(() => standardLogisticsEstimate({ lines: [{ unitWeightG: g(1), quantity: 0 }], shipping: S }))).toBe("INVALID_INPUT");
    expect(code(() => standardLogisticsEstimate({ lines: [{ unitWeightG: g(1), quantity: 1 }], shipping: { ...S, standardRateCadPerKg: 0 } }))).toBe("INVALID_INPUT");
    expect(code(() => standardLogisticsEstimate({ lines: [{ unitWeightG: g(1), quantity: 1 }], shipping: { ...S, standardMinimumCad: -1 } }))).toBe("INVALID_INPUT");
    expect(code(() => standardLogisticsEstimate({ lines: [{ unitWeightG: g(2), quantity: Number.MAX_SAFE_INTEGER }], shipping: S }))).toBe("INVALID_INPUT");
  });
});

describe("standaloneEstimate (§4)", () => {
  it("0.15 kg belt: $10 and best-value-combined", () => {
    expect(standaloneEstimate({ unitWeightG: g(150), shipping: S })).toMatchObject({ estimateCents: 1000, bestValueCombined: true });
  });
  it("0.365 kg T-shirt: $11, not best-value-combined", () => {
    expect(standaloneEstimate({ unitWeightG: g(365), shipping: S })).toMatchObject({ estimateCents: 1100, bestValueCombined: false });
  });
  it("boundary: 333 g (9.99) flags, 334 g (10.02) does not; exactly the minimum does not", () => {
    expect(standaloneEstimate({ unitWeightG: g(333), shipping: S }).bestValueCombined).toBe(true);
    expect(standaloneEstimate({ unitWeightG: g(334), shipping: S }).bestValueCombined).toBe(false);
    const exact = standaloneEstimate({ unitWeightG: g(1000), shipping: { standardRateCadPerKg: 10, standardMinimumCad: 10 } });
    expect(exact.bestValueCombined).toBe(false);
  });
  it("matches the order-level estimate for one unit", () => {
    for (const w of [0, 150, 365, 830, 1320]) {
      expect(standaloneEstimate({ unitWeightG: g(w), shipping: S }).estimateCents).toBe(
        standardLogisticsEstimate({ lines: [{ unitWeightG: g(w), quantity: 1 }], shipping: S }).estimateCents,
      );
    }
  });
  it("rejects non-integer weight", () => {
    expect(code(() => standaloneEstimate({ unitWeightG: 1.5 as ReturnType<typeof g>, shipping: S }))).toBe("INVALID_INPUT");
  });
});

describe("priorityShippingCharge (§34, D-P11)", () => {
  const charge = (multiplier: string, routeCostCents: number = PRIORITY.routeCostCents) =>
    priorityShippingCharge({ routeCostCents: cents(routeCostCents), multiplier: rate(multiplier), shipping: S });
  it("lower bound 1.10 and upper bound 1.15 are accepted", () => {
    expect(charge(PRIORITY.min).chargeCents).toBe(PRIORITY.minCharge);
    expect(charge(PRIORITY.max).chargeCents).toBe(PRIORITY.maxCharge);
  });
  it("default 1.15 on a $87.33 route cost rounds half-up to cents", () => {
    // 87.33 x 1.15 = 100.4295 -> 100.43
    expect(charge("1.15", 8733).chargeCents).toBe(10043);
    // 0.10 x 1.15 = 0.115 -> 0.12 (half-up)
    expect(charge("1.15", 10).chargeCents).toBe(12);
  });
  it("out of range throws MULTIPLIER_OUT_OF_RANGE", () => {
    expect(code(() => charge("1.0999"))).toBe("MULTIPLIER_OUT_OF_RANGE");
    expect(code(() => charge("1.1501"))).toBe("MULTIPLIER_OUT_OF_RANGE");
    expect(code(() => charge("1"))).toBe("MULTIPLIER_OUT_OF_RANGE");
  });
  it("breakdown exposes the exact charge", () => {
    expect(charge("1.15", 8733).breakdown).toMatchObject({ routeCostCad: "87.33", multiplier: "1.15", chargeCadExact: "100.4295" });
  });
  it("rejects negative route cost", () => {
    expect(code(() => charge("1.15", -1))).toBe("INVALID_INPUT");
  });
});

describe("volumetricWeight (§38)", () => {
  for (const v of VOLUMETRIC) {
    it(`${v.name}: ${v.kg} kg = ${v.volumetricG} g`, () => {
      const r = volumetricWeight({ lengthCm: decimalString(v.l), widthCm: decimalString(v.w), heightCm: decimalString(v.h), divisor: S.volumetricDivisor });
      expect(r.volumetricG).toBe(v.volumetricG);
      expect(r.breakdown.volumetricKg).toBe(v.kg);
    });
  }
  it("Haul 3 37x28x19 / 6000 = 3.28066.. kg -> 3281 g, half-up", () => {
    const r = volumetricWeight({ lengthCm: decimalString("37"), widthCm: decimalString("28"), heightCm: decimalString("19"), divisor: 6000 });
    expect(r.breakdown.volumeCm3).toBe("19684");
    expect(r.volumetricG).toBe(3281);
  });
  it("accepts decimal dimensions and rounds half-up to grams", () => {
    // 10.5 x 10 x 10 = 1050 cm3 / 4000 = 0.2625 kg = 262.5 g -> 263
    expect(volumetricWeight({ lengthCm: decimalString("10.5"), widthCm: decimalString("10"), heightCm: decimalString("10"), divisor: 4000 }).volumetricG).toBe(263);
  });
  it("rejects non-positive dimensions or divisor", () => {
    const ok = { lengthCm: decimalString("1"), widthCm: decimalString("1"), heightCm: decimalString("1"), divisor: 6000 };
    expect(code(() => volumetricWeight({ ...ok, lengthCm: decimalString("0") }))).toBe("INVALID_INPUT");
    expect(code(() => volumetricWeight({ ...ok, widthCm: decimalString("-1") }))).toBe("INVALID_INPUT");
    expect(code(() => volumetricWeight({ ...ok, heightCm: decimalString("0") }))).toBe("INVALID_INPUT");
    expect(code(() => volumetricWeight({ ...ok, divisor: 0 }))).toBe("INVALID_INPUT");
  });
});
