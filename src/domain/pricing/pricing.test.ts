import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import { EngineError } from "@/contracts/engine";
import { cents, decimalString, fen, rate } from "@/contracts/money";
import { DEFAULT_SETTINGS } from "@/contracts/settings";
import {
  ACQUISITION,
  MIN_PROFIT_BOUNDARIES,
  REFERENCE_PRICES,
  ROUNDING_TABLE,
  SAVINGS_BANDS,
} from "../../../tests/fixtures/handoff-examples";
import { acquisitionCost, evaluateOverride, minimumProfit, recommendedPrice, roundSellingPrice, savingsIndicator } from "./pricing";

const P = DEFAULT_SETTINGS.pricing;
const FX = DEFAULT_SETTINGS.fx;
const ds = decimalString;

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof EngineError ? e.code : "OTHER";
  }
  return "NONE";
};

describe("acquisitionCost", () => {
  it("handoff §20: (130 + 5) x 0.245 = 33.075 -> 3308 cents (full precision kept)", () => {
    const r = acquisitionCost({
      costFen: fen(ACQUISITION.costFen),
      domesticFen: fen(ACQUISITION.domesticFen),
      internalCnyToCad: rate(ACQUISITION.internalCnyToCad),
    });
    expect(r.acquisitionCad).toBe(ACQUISITION.expectedCad);
    expect(r.acquisitionCents).toBe(ACQUISITION.expectedCents);
    expect(r.breakdown).toMatchObject({ costCny: "130", domesticCny: "5", totalCny: "135", internalCnyToCad: "0.245" });
  });
  it("zero domestic freight", () => {
    const r = acquisitionCost({ costFen: fen(10000), domesticFen: fen(0), internalCnyToCad: rate("0.245") });
    expect(r.acquisitionCad).toBe("24.5");
    expect(r.acquisitionCents).toBe(2450);
  });
  it("zero cost and zero domestic", () => {
    expect(acquisitionCost({ costFen: fen(0), domesticFen: fen(0), internalCnyToCad: rate("0.245") }).acquisitionCad).toBe("0");
  });
  it("rejects negatives and non-positive rate", () => {
    expect(code(() => acquisitionCost({ costFen: fen(-1), domesticFen: fen(0), internalCnyToCad: rate("0.245") }))).toBe("INVALID_INPUT");
    expect(code(() => acquisitionCost({ costFen: fen(1), domesticFen: fen(-1), internalCnyToCad: rate("0.245") }))).toBe("INVALID_INPUT");
    expect(code(() => acquisitionCost({ costFen: fen(1), domesticFen: fen(1), internalCnyToCad: rate("0") }))).toBe("INVALID_INPUT");
  });
});

describe("minimumProfit (D-12 boundaries)", () => {
  for (const row of MIN_PROFIT_BOUNDARIES) {
    it(`acquisition ${row.acquisition} -> ${row.expectedCents} cents (tier ${row.tierFromCad})`, () => {
      const r = minimumProfit({ acquisitionCad: ds(row.acquisition), tiers: P.minProfitTiers });
      expect(r.minimumProfitCents).toBe(row.expectedCents);
      expect(r.tierFromCad).toBe(row.tierFromCad);
    });
  }
  it("exactly 15 / 40 / 80 take the higher tier, just below the lower", () => {
    const at = (a: string) => minimumProfit({ acquisitionCad: ds(a), tiers: P.minProfitTiers }).minimumProfitCents;
    expect([at("14.999999"), at("15")]).toEqual([300, 500]);
    expect([at("39.999999"), at("40")]).toEqual([500, 800]);
    expect([at("79.999999"), at("80")]).toEqual([800, 1200]);
  });
  it("works with unsorted tiers", () => {
    const tiers = [...P.minProfitTiers].reverse();
    expect(minimumProfit({ acquisitionCad: ds("45"), tiers }).minimumProfitCents).toBe(800);
    expect(minimumProfit({ acquisitionCad: ds("1"), tiers }).minimumProfitCents).toBe(300);
  });
  it("throws when no tier covers the cost or the cost is negative", () => {
    expect(code(() => minimumProfit({ acquisitionCad: ds("5"), tiers: [{ fromCad: 10, profitCad: 3 }] }))).toBe("INVALID_INPUT");
    expect(code(() => minimumProfit({ acquisitionCad: ds("5"), tiers: [] }))).toBe("INVALID_INPUT");
    expect(code(() => minimumProfit({ acquisitionCad: ds("-1"), tiers: P.minProfitTiers }))).toBe("INVALID_INPUT");
  });
});

describe("roundSellingPrice (D-01 always up)", () => {
  for (const row of ROUNDING_TABLE) {
    it(`raw ${row.raw} -> ${row.expectedCents} cents`, () => {
      expect(roundSellingPrice({ rawCad: ds(row.raw), rounding: P.rounding }).priceCents).toBe(row.expectedCents);
    });
  }
  it("exact values unchanged: 19.00, 20.00, 25.00", () => {
    const r = (v: string) => roundSellingPrice({ rawCad: ds(v), rounding: P.rounding }).priceCents;
    expect([r("19.00"), r("20.00"), r("25.00")]).toEqual([1900, 2000, 2500]);
  });
  it("19.01 and 19.99 -> $20; 20.01 -> $25", () => {
    const r = (v: string) => roundSellingPrice({ rawCad: ds(v), rounding: P.rounding }).priceCents;
    expect([r("19.01"), r("19.99"), r("20.01")]).toEqual([2000, 2000, 2500]);
  });
  it("reports the step used", () => {
    expect(roundSellingPrice({ rawCad: ds("10.70"), rounding: P.rounding }).stepCad).toBe(1);
    expect(roundSellingPrice({ rawCad: ds("20"), rounding: P.rounding }).stepCad).toBe(5);
  });
  it("zero stays zero; never returns less than raw", () => {
    expect(roundSellingPrice({ rawCad: ds("0"), rounding: P.rounding }).priceCents).toBe(0);
    expect(roundSellingPrice({ rawCad: ds("0.0001"), rounding: P.rounding }).priceCents).toBe(100);
  });
  it("honours custom thresholds and steps", () => {
    const rounding = { mode: "ceil" as const, thresholdCad: 10, belowStepCad: 0.5, aboveStepCad: 2 };
    expect(roundSellingPrice({ rawCad: ds("3.01"), rounding }).priceCents).toBe(350);
    expect(roundSellingPrice({ rawCad: ds("10.01"), rounding }).priceCents).toBe(1200);
  });
  it("rejects negative raw, steps that do not give whole cents", () => {
    expect(code(() => roundSellingPrice({ rawCad: ds("-1"), rounding: P.rounding }))).toBe("INVALID_INPUT");
    expect(code(() => roundSellingPrice({ rawCad: ds("1.0001"), rounding: { ...P.rounding, belowStepCad: 0.001 } }))).toBe("INVALID_INPUT");
    expect(code(() => roundSellingPrice({ rawCad: ds("1"), rounding: { ...P.rounding, belowStepCad: 0 } }))).toBe("INVALID_INPUT");
  });
});

describe("recommendedPrice reference rows (PRICING_ENGINE §5)", () => {
  for (const row of REFERENCE_PRICES) {
    it(`${row.name}: acquisition ${row.acquisition}, raw ${row.rawPrice} -> ${row.priceCents} cents`, () => {
      const r = recommendedPrice({
        costFen: fen(row.costFen),
        domesticFen: fen(row.domesticFen),
        valueTier: row.tier,
        fx: FX,
        pricing: P,
      });
      expect(r.acquisitionCad).toBe(row.acquisition);
      expect(r.rawPriceCad).toBe(row.rawPrice);
      expect(r.recommendedPriceCents).toBe(row.priceCents);
    });
  }
  it("260 shoes with 15 domestic -> $85, not $80 (documented round-up consequence)", () => {
    const r = recommendedPrice({ costFen: fen(26000), domesticFen: fen(1500), valueTier: "basic", fx: FX, pricing: P });
    expect(r.recommendedPriceCents).toBe(8500);
    expect(r.percentageProfitCad).toBe("13.475");
    expect(r.recommendedProfitCad).toBe("13.475");
  });
  it("130 hoodie: 20% -> 40, 25% -> 45", () => {
    const base = { costFen: fen(13000), domesticFen: fen(500), fx: FX, pricing: P };
    expect(recommendedPrice({ ...base, valueTier: "basic" }).recommendedPriceCents).toBe(4000);
    expect(recommendedPrice({ ...base, valueTier: "standard" }).recommendedPriceCents).toBe(4500);
  });
  it("minimum profit wins when larger than the percentage (72 shirt)", () => {
    const r = recommendedPrice({ costFen: fen(7200), domesticFen: fen(500), valueTier: "basic", fx: FX, pricing: P });
    expect(r.minimumProfitCents).toBe(500);
    expect(r.percentageProfitCad).toBe("3.773");
    expect(r.recommendedProfitCad).toBe("5");
    expect(r.breakdown.profitSource).toBe("minimum");
  });
  it("percentage wins when larger (120 shoes) and returns typed markup/acquisition cents", () => {
    const r = recommendedPrice({ costFen: fen(12000), domesticFen: fen(1500), valueTier: "basic", fx: FX, pricing: P });
    expect(r.breakdown.profitSource).toBe("percentage");
    expect(r.markupRate).toBe("0.2");
    expect(r.acquisitionCents).toBe(3308);
    expect(r.breakdown.recommendedPriceCad).toBe("40");
  });
  it("every value tier uses its own markup", () => {
    const r = (valueTier: keyof typeof P.valueTierMarkups) =>
      recommendedPrice({ costFen: fen(100000), domesticFen: fen(0), valueTier, fx: FX, pricing: P }).markupRate;
    expect([r("basic"), r("standard"), r("strong_value"), r("premium_opportunity")]).toEqual(["0.2", "0.25", "0.3", "0.35"]);
  });
  it("rounding up always satisfies the minimum profit (sweep over costs)", () => {
    for (let costFen = 0; costFen <= 60000; costFen += 137) {
      const r = recommendedPrice({ costFen: fen(costFen), domesticFen: fen(500), valueTier: "basic", fx: FX, pricing: P });
      const margin = r.recommendedPriceCents - r.acquisitionCents;
      expect(margin).toBeGreaterThanOrEqual(r.minimumProfitCents - 1); // acquisitionCents is half-up rounded
      expect(new Decimal(r.recommendedPriceCents).div(100).gte(r.rawPriceCad)).toBe(true);
    }
  });
});

describe("evaluateOverride", () => {
  const acq = ds("33.075");
  it("no warnings at or above acquisition + minimum profit", () => {
    const r = evaluateOverride({ overridePriceCents: cents(3808), acquisitionCad: acq, minimumProfitCents: cents(500) });
    expect(r.warnings).toEqual([]);
    expect(r.marginCents).toBe(501); // 38.08 - 33.075 = 5.005 -> 5.01
  });
  it("margin is override - acquisition half-up to cents (signed)", () => {
    const up = evaluateOverride({ overridePriceCents: cents(4000), acquisitionCad: acq, minimumProfitCents: cents(500) });
    expect(up.marginCents).toBe(693); // 40 - 33.075 = 6.925 -> 6.93
    const down = evaluateOverride({ overridePriceCents: cents(3000), acquisitionCad: acq, minimumProfitCents: cents(500) });
    expect(down.marginCents).toBe(-308); // -3.075 -> half-up away from zero
  });
  it("exactly acquisition + minimum is not a warning; one cent less is", () => {
    const at = evaluateOverride({ overridePriceCents: cents(3500), acquisitionCad: ds("30"), minimumProfitCents: cents(500) });
    expect(at.warnings).toEqual([]);
    const below = evaluateOverride({ overridePriceCents: cents(3499), acquisitionCad: ds("30"), minimumProfitCents: cents(500) });
    expect(below.warnings).toEqual(["BELOW_MIN_PROFIT"]);
  });
  it("below cost reports BELOW_MIN_PROFIT and BELOW_COST", () => {
    const r = evaluateOverride({ overridePriceCents: cents(2999), acquisitionCad: ds("30"), minimumProfitCents: cents(500) });
    expect(r.warnings).toEqual(["BELOW_MIN_PROFIT", "BELOW_COST"]);
    expect(r.marginCents).toBe(-1);
    expect(r.breakdown.minimumAcceptablePriceCad).toBe("35");
  });
  it("exactly at cost is BELOW_MIN_PROFIT only", () => {
    const r = evaluateOverride({ overridePriceCents: cents(3000), acquisitionCad: ds("30"), minimumProfitCents: cents(500) });
    expect(r.warnings).toEqual(["BELOW_MIN_PROFIT"]);
    expect(r.marginCents).toBe(0);
  });
  it("rejects invalid inputs", () => {
    expect(code(() => evaluateOverride({ overridePriceCents: cents(-1), acquisitionCad: acq, minimumProfitCents: cents(0) }))).toBe("INVALID_INPUT");
    expect(code(() => evaluateOverride({ overridePriceCents: cents(1), acquisitionCad: acq, minimumProfitCents: cents(-1) }))).toBe("INVALID_INPUT");
    expect(code(() => evaluateOverride({ overridePriceCents: cents(1), acquisitionCad: ds("-1"), minimumProfitCents: cents(0) }))).toBe("INVALID_INPUT");
  });
});

describe("savingsIndicator (§28)", () => {
  for (const row of SAVINGS_BANDS) {
    it(row.name, () => {
      const r = savingsIndicator({
        comparableRetailCents: cents(row.retail),
        effectivePriceCents: cents(row.price),
        standaloneLogisticsCents: cents(row.logistics),
        thresholds: P.savingsThresholds,
      });
      expect(r.indicator).toBe(row.indicator);
      expect(r.savingsCents).toBe(row.savings);
      expect(r.savingsRate).toBe(row.rate);
      expect(r.estimatedCustomerTotalCents).toBe(row.price + row.logistics);
    });
  }
  it("null comparable retail -> unknown, no savings", () => {
    const r = savingsIndicator({
      comparableRetailCents: null,
      effectivePriceCents: cents(4000),
      standaloneLogisticsCents: cents(1000),
      thresholds: P.savingsThresholds,
    });
    expect(r).toMatchObject({ indicator: "unknown", savingsCents: null, savingsRate: null, estimatedCustomerTotalCents: 5000 });
    expect(r.breakdown.estimatedCustomerTotalCad).toBe("50");
  });
  it("rejects zero/negative retail and negative price inputs", () => {
    const base = { effectivePriceCents: cents(1), standaloneLogisticsCents: cents(1), thresholds: P.savingsThresholds };
    expect(code(() => savingsIndicator({ ...base, comparableRetailCents: cents(0) }))).toBe("INVALID_INPUT");
    expect(code(() => savingsIndicator({ ...base, comparableRetailCents: cents(-5) }))).toBe("INVALID_INPUT");
    expect(code(() => savingsIndicator({ ...base, effectivePriceCents: cents(-1), comparableRetailCents: null }))).toBe("INVALID_INPUT");
    expect(code(() => savingsIndicator({ ...base, standaloneLogisticsCents: cents(-1), comparableRetailCents: null }))).toBe("INVALID_INPUT");
  });
});
