import { describe, expect, it } from "vitest";
import { EngineError } from "@/contracts/engine";
import { cents, fen, grams, rate } from "@/contracts/money";
import { actualProfit, expectedProfit } from "./profit";

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof EngineError ? e.code : "OTHER";
  }
  return "NONE";
};

const eline = (unitPriceCents: number, estUnitAcquisitionCents: number, estUnitWeightG: number, quantity: number) => ({
  unitPriceCents: cents(unitPriceCents),
  estUnitAcquisitionCents: cents(estUnitAcquisitionCents),
  estUnitWeightG: grams(estUnitWeightG),
  quantity,
});

describe("expectedProfit (§40)", () => {
  it("hoodie $40 (acq 33.08, 830 g) with $25 logistics at 26.32/kg", () => {
    const r = expectedProfit({
      lines: [eline(4000, 3308, 830, 1)],
      customerLogisticsCents: cents(2500),
      adjustmentsCents: cents(0),
      estimatedFreightCostCadPerKg: 26.32,
    });
    // product 692 ; freight 0.83 x 26.32 = 21.8456 -> 2185 ; shipping 2500 - 2185 = 315 ; gross 1007
    expect(r.expectedProductProfitCents).toBe(692);
    expect(r.estimatedAllocatedFreightCents).toBe(2185);
    expect(r.expectedShippingProfitCents).toBe(315);
    expect(r.expectedGrossProfitCents).toBe(1007);
    expect(r.breakdown.estimatedAllocatedFreightCadExact).toBe("21.8456");
    expect(r.breakdown.totalEstimatedWeightKg).toBe("0.83");
  });
  it("quantity > 1 multiplies profit and weight", () => {
    const r = expectedProfit({
      lines: [eline(2500, 1887, 365, 3)],
      customerLogisticsCents: cents(3300),
      adjustmentsCents: cents(0),
      estimatedFreightCostCadPerKg: 26.32,
    });
    expect(r.expectedProductProfitCents).toBe(1839);
    expect(r.breakdown.totalEstimatedWeightKg).toBe("1.095");
    // 1.095 x 26.32 = 28.8204 -> 2882
    expect(r.estimatedAllocatedFreightCents).toBe(2882);
    expect(r.expectedShippingProfitCents).toBe(418);
    expect(r.expectedGrossProfitCents).toBe(2257);
  });
  it("freight is rounded once over the summed weight, not per line", () => {
    // two 0.001 kg lines at 5.5/kg: each 0.0055 -> 1 cent (0.55c rounds to 1) => per-line 2c; summed 0.011 -> 1c
    const r = expectedProfit({
      lines: [eline(100, 0, 1, 1), eline(100, 0, 1, 1)],
      customerLogisticsCents: cents(0),
      adjustmentsCents: cents(0),
      estimatedFreightCostCadPerKg: 5.5,
    });
    expect(r.estimatedAllocatedFreightCents).toBe(1);
  });
  it("signed adjustments are added; negative profits stay negative", () => {
    const r = expectedProfit({
      lines: [eline(1000, 1500, 100, 1)],
      customerLogisticsCents: cents(1000),
      adjustmentsCents: cents(-300),
      estimatedFreightCostCadPerKg: 26.32,
    });
    expect(r.expectedProductProfitCents).toBe(-500);
    expect(r.estimatedAllocatedFreightCents).toBe(263); // 0.1 kg x 26.32 = 2.632
    expect(r.expectedShippingProfitCents).toBe(737);
    expect(r.expectedGrossProfitCents).toBe(-500 + 737 - 300);
    const plus = expectedProfit({
      lines: [],
      customerLogisticsCents: cents(0),
      adjustmentsCents: cents(250),
      estimatedFreightCostCadPerKg: 26.32,
    });
    expect(plus.expectedGrossProfitCents).toBe(250);
  });
  it("rejects invalid inputs", () => {
    const base = { lines: [eline(1, 1, 1, 1)], customerLogisticsCents: cents(0), adjustmentsCents: cents(0), estimatedFreightCostCadPerKg: 26.32 };
    expect(code(() => expectedProfit({ ...base, customerLogisticsCents: cents(-1) }))).toBe("INVALID_INPUT");
    expect(code(() => expectedProfit({ ...base, estimatedFreightCostCadPerKg: -1 }))).toBe("INVALID_INPUT");
    expect(code(() => expectedProfit({ ...base, estimatedFreightCostCadPerKg: Number.NaN }))).toBe("INVALID_INPUT");
    expect(code(() => expectedProfit({ ...base, lines: [eline(1, 1, 1, 0)] }))).toBe("INVALID_INPUT");
    expect(code(() => expectedProfit({ ...base, lines: [eline(-1, 1, 1, 1)] }))).toBe("INVALID_INPUT");
    expect(code(() => expectedProfit({ ...base, lines: [eline(1, -1, 1, 1)] }))).toBe("INVALID_INPUT");
    expect(code(() => expectedProfit({ ...base, adjustmentsCents: 1.5 as ReturnType<typeof cents> }))).toBe("INVALID_INPUT");
  });
});

const pline = (key: string, quantity: number, unit: number | null, domestic: number | null, batchRate: string | null) => ({
  key,
  quantity,
  actualUnitCostFen: unit === null ? null : fen(unit),
  allocatedDomesticFen: domestic === null ? null : fen(domestic),
  batchCnyToCadRate: batchRate === null ? null : rate(batchRate),
});
const haul = (haulId: string, freight: number | null, services: number | null, other: number | null) => ({
  haulId,
  freightCents: freight === null ? null : cents(freight),
  servicesCents: services === null ? null : cents(services),
  otherCents: other === null ? null : cents(other),
});

describe("actualProfit (§41, D-10)", () => {
  it("complete inputs: revenue minus acquisition, freight, services and other", () => {
    const r = actualProfit({
      revenueCents: cents(8000),
      purchasingLines: [pline("a", 1, 13000, 500, "0.23983")], // 135 x 0.23983 = 32.37705 -> 3238
      haulAllocations: [haul("h1", 2185, 100, 50)],
      orderOtherDirectCostsCents: cents(25),
    });
    expect(r.incomplete).toBe(false);
    expect(r.missing).toEqual([]);
    expect(r.acquisitionCents).toBe(3238);
    expect(r.freightCents).toBe(2185);
    expect(r.servicesCents).toBe(100);
    expect(r.otherCostsCents).toBe(75);
    expect(r.revenueCents).toBe(8000);
    expect(r.grossProfitCents).toBe(8000 - 3238 - 2185 - 100 - 75);
    expect(r.breakdown.grossProfitCad).toBe("24.02");
  });
  it("quantity > 1 multiplies unit cost before adding the line's domestic allocation", () => {
    const r = actualProfit({
      revenueCents: cents(10000),
      purchasingLines: [pline("a", 3, 5000, 300, "0.25")], // (150 + 3) x 0.25 = 38.25
      haulAllocations: [],
      orderOtherDirectCostsCents: cents(0),
    });
    expect(r.acquisitionCents).toBe(3825);
    expect(r.grossProfitCents).toBe(6175);
  });
  it("sums several purchasing lines and several hauls (order split across hauls)", () => {
    const r = actualProfit({
      revenueCents: cents(20000),
      purchasingLines: [pline("a", 1, 10000, 0, "0.245"), pline("b", 2, 5000, 100, "0.23983")],
      haulAllocations: [haul("h1", 1000, 10, 5), haul("h2", 500, 0, 0)],
      orderOtherDirectCostsCents: cents(100),
    });
    // a: 100 x 0.245 = 24.50 -> 2450 ; b: (100 + 1) x 0.23983 = 24.22283 -> 2422
    expect(r.acquisitionCents).toBe(4872);
    expect(r.freightCents).toBe(1500);
    expect(r.servicesCents).toBe(10);
    expect(r.otherCostsCents).toBe(105);
    expect(r.grossProfitCents).toBe(20000 - 4872 - 1500 - 10 - 105);
  });
  it("missing batch rate -> incomplete, line contributes nothing, never estimated", () => {
    const r = actualProfit({
      revenueCents: cents(8000),
      purchasingLines: [pline("a", 1, 13000, 500, null)],
      haulAllocations: [haul("h1", 100, 0, 0)],
      orderOtherDirectCostsCents: cents(0),
    });
    expect(r.incomplete).toBe(true);
    expect(r.missing).toEqual(["purchasingLines.a.batchCnyToCadRate"]);
    expect(r.acquisitionCents).toBe(0);
    expect(r.grossProfitCents).toBe(7900);
    expect(r.breakdown.missingCount).toBe("1");
  });
  it("lists every missing input in input order", () => {
    const r = actualProfit({
      revenueCents: cents(1000),
      purchasingLines: [pline("a", 1, null, null, null), pline("b", 1, 100, null, "0.24")],
      haulAllocations: [haul("h1", null, 5, null), haul("h2", 7, null, 3)],
      orderOtherDirectCostsCents: cents(0),
    });
    expect(r.incomplete).toBe(true);
    expect(r.missing).toEqual([
      "purchasingLines.a.actualUnitCostFen",
      "purchasingLines.a.allocatedDomesticFen",
      "purchasingLines.a.batchCnyToCadRate",
      "purchasingLines.b.allocatedDomesticFen",
      "haulAllocations.h1.freightCents",
      "haulAllocations.h1.otherCents",
      "haulAllocations.h2.servicesCents",
    ]);
    expect(r.acquisitionCents).toBe(0);
    expect(r.freightCents).toBe(7);
    expect(r.servicesCents).toBe(5);
    expect(r.otherCostsCents).toBe(3);
    expect(r.grossProfitCents).toBe(1000 - 7 - 5 - 3);
  });
  it("a loss is a negative gross profit", () => {
    const r = actualProfit({
      revenueCents: cents(1000),
      purchasingLines: [pline("a", 1, 10000, 0, "0.25")],
      haulAllocations: [],
      orderOtherDirectCostsCents: cents(0),
    });
    expect(r.grossProfitCents).toBe(-1500);
  });
  it("rejects invalid inputs", () => {
    const ok = { revenueCents: cents(0), purchasingLines: [], haulAllocations: [], orderOtherDirectCostsCents: cents(0) };
    expect(code(() => actualProfit({ ...ok, revenueCents: 1.5 as ReturnType<typeof cents> }))).toBe("INVALID_INPUT");
    expect(code(() => actualProfit({ ...ok, orderOtherDirectCostsCents: cents(-1) }))).toBe("INVALID_INPUT");
    expect(code(() => actualProfit({ ...ok, purchasingLines: [pline("a", 0, 1, 1, "0.2")] }))).toBe("INVALID_INPUT");
    expect(code(() => actualProfit({ ...ok, purchasingLines: [pline("a", 1, -1, 1, "0.2")] }))).toBe("INVALID_INPUT");
    expect(code(() => actualProfit({ ...ok, purchasingLines: [pline("a", 1, 1, -1, "0.2")] }))).toBe("INVALID_INPUT");
    expect(code(() => actualProfit({ ...ok, purchasingLines: [pline("a", 1, 1, 1, "0")] }))).toBe("INVALID_INPUT");
    expect(code(() => actualProfit({ ...ok, haulAllocations: [haul("h", -1, 0, 0)] }))).toBe("INVALID_INPUT");
  });
});
