import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import { EngineError } from "@/contracts/engine";
import { cents, grams, rate } from "@/contracts/money";
import { HAULS, makeRng } from "../../../tests/fixtures/handoff-examples";
import { allocateHaulCosts, haulFinalFreight } from "./haul";

const g = grams;
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof EngineError ? e.code : "OTHER";
  }
  return "NONE";
};
/** Per-kg figure from engine outputs: final CAD cents / (final grams / 1000), half-up to cents. */
const perKgCents = (cadCents: number, finalG: number) =>
  new Decimal(cadCents).div(new Decimal(finalG).div(1000)).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();

describe("haulFinalFreight (§29-32)", () => {
  it("Haul 1: freight ¥212 + services ¥51.39 = ¥263.39", () => {
    const h = HAULS.haul1;
    const freight = haulFinalFreight({ currency: "CNY", initialMinor: h.freightInitialFen, refundMinor: h.refundFen, fxToCad: null });
    expect(freight.finalMinor).toBe(21200);
    expect(h.servicesFen.reduce((a, b) => a + b, 0)).toBe(h.servicesTotalFen);
    expect(freight.finalMinor + h.servicesTotalFen).toBe(h.totalFen);
    expect(freight.finalMinor + h.servicesTotalFen).toBe(26339);
  });
  it("Haul 2: ¥528 - ¥76 = ¥452; ¥102.73/kg; $24.64/kg at 0.23983", () => {
    const h = HAULS.haul2;
    const r = haulFinalFreight({ currency: "CNY", initialMinor: h.initialFen, refundMinor: h.refundFen, fxToCad: rate(h.fxToCad) });
    expect(r.finalMinor).toBe(45200);
    expect(r.finalMinor).toBe(h.finalFen);
    expect(r.incomplete).toBe(false);
    expect(r.finalCadCents).toBe(10840); // 452 x 0.23983 = 108.40316
    expect(new Decimal(r.finalMinor).div(100).div(new Decimal(h.finalG).div(1000)).toFixed(2)).toBe(h.perKgCnyApprox);
    expect(perKgCents(r.finalCadCents!, h.finalG)).toBe(h.perKgCadCents);
    expect(perKgCents(r.finalCadCents!, h.finalG)).toBe(2464);
  });
  it("Haul 3: ¥414 - ¥38 = ¥376; ¥119.55/kg; $28.67/kg at 0.23983", () => {
    const h = HAULS.haul3;
    const r = haulFinalFreight({ currency: "CNY", initialMinor: h.initialFen, refundMinor: h.refundFen, fxToCad: rate(h.fxToCad) });
    expect(r.finalMinor).toBe(37600);
    expect(r.finalCadCents).toBe(9018); // 376 x 0.23983 = 90.17608
    expect(new Decimal(r.finalMinor).div(100).div(new Decimal(h.finalG).div(1000)).toFixed(2)).toBe(h.perKgCnyApprox);
    expect(perKgCents(r.finalCadCents!, h.finalG)).toBe(h.perKgCadCents);
    expect(perKgCents(r.finalCadCents!, h.finalG)).toBe(2867);
  });
  it("Hauls 2+3 combined: ¥828 = $198.58, 7,545 kg final -> $26.32/kg baseline", () => {
    const c = HAULS.combined23;
    const fx = rate(HAULS.haul2.fxToCad);
    const h2 = haulFinalFreight({ currency: "CNY", initialMinor: HAULS.haul2.initialFen, refundMinor: HAULS.haul2.refundFen, fxToCad: fx });
    const h3 = haulFinalFreight({ currency: "CNY", initialMinor: HAULS.haul3.initialFen, refundMinor: HAULS.haul3.refundFen, fxToCad: fx });
    expect(h2.finalMinor + h3.finalMinor).toBe(c.finalFen);
    expect(HAULS.haul2.finalG + HAULS.haul3.finalG).toBe(c.finalG);
    const combined = haulFinalFreight({ currency: "CNY", initialMinor: c.finalFen, refundMinor: 0, fxToCad: fx });
    expect(combined.finalCadCents).toBe(c.cadCents);
    expect(h2.finalCadCents! + h3.finalCadCents!).toBe(c.cadCents);
    expect(perKgCents(combined.finalCadCents!, c.finalG)).toBe(c.perKgCadCents);
    expect(perKgCents(combined.finalCadCents!, c.finalG)).toBe(2632);
  });
  it("missing FX -> incomplete, no CAD figure (never estimated)", () => {
    const r = haulFinalFreight({ currency: "CNY", initialMinor: 52800, refundMinor: 7600, fxToCad: null });
    expect(r).toMatchObject({ finalMinor: 45200, finalCadCents: null, incomplete: true });
    expect(r.breakdown.fxToCad).toBe("missing");
  });
  it("USD hauls use cents as minor units with the effective market x bank rate", () => {
    const r = haulFinalFreight({ currency: "USD", initialMinor: 10000, refundMinor: 0, fxToCad: rate("1.43946516") });
    expect(r).toMatchObject({ finalMinor: 10000, finalCadCents: 14395, incomplete: false });
    expect(r.breakdown.currency).toBe("USD");
  });
  it("full refund -> zero", () => {
    expect(haulFinalFreight({ currency: "CNY", initialMinor: 500, refundMinor: 500, fxToCad: rate("0.24") }).finalCadCents).toBe(0);
  });
  it("rejects negative amounts, refund > initial, non-positive fx", () => {
    expect(code(() => haulFinalFreight({ currency: "CNY", initialMinor: -1, refundMinor: 0, fxToCad: null }))).toBe("INVALID_INPUT");
    expect(code(() => haulFinalFreight({ currency: "CNY", initialMinor: 1, refundMinor: -1, fxToCad: null }))).toBe("INVALID_INPUT");
    expect(code(() => haulFinalFreight({ currency: "CNY", initialMinor: 1, refundMinor: 2, fxToCad: null }))).toBe("INVALID_INPUT");
    expect(code(() => haulFinalFreight({ currency: "CNY", initialMinor: 1, refundMinor: 0, fxToCad: rate("0") }))).toBe("INVALID_INPUT");
  });
});

describe("allocateHaulCosts (§39, D-11)", () => {
  const haul1Units = HAULS.haul1.warehouseUnitsG.map((w, i) => ({ orderId: `o${i + 1}`, warehouseWeightG: g(w) }));
  const costs = { finalFreightCadCents: cents(5000), servicesCadCents: cents(1234), otherDirectCostsCents: cents(777) };

  it("Haul 1 units 375,900,185,125,800,1435 sum to 3820 g", () => {
    const r = allocateHaulCosts({ ...costs, units: haul1Units });
    expect(r.totalWeightG).toBe(HAULS.haul1.warehouseTotalG);
    expect(r.totalWeightG).toBe(3820);
    expect(r.orders.map((o) => o.weightG)).toEqual([375, 900, 185, 125, 800, 1435]);
  });
  it("Haul 1: each component sums exactly and follows the weight share", () => {
    const r = allocateHaulCosts({ ...costs, units: haul1Units });
    expect(r.orders.reduce((a, o) => a + o.freightCents, 0)).toBe(5000);
    expect(r.orders.reduce((a, o) => a + o.servicesCents, 0)).toBe(1234);
    expect(r.orders.reduce((a, o) => a + o.otherCents, 0)).toBe(777);
    // 5000 x 375/3820 = 490.837.. ; 1435/3820 -> 1878.27..
    expect(r.orders[0]!.freightCents).toBe(491);
    expect(r.orders[5]!.freightCents).toBe(1878);
    expect(r.orders[0]!.share.startsWith("0.0981675392670157068")).toBe(true);
    expect(r.breakdown).toMatchObject({ freightAllocatedCents: "5000", servicesAllocatedCents: "1234", otherAllocatedCents: "777" });
  });
  it("Haul 1 full total ¥263.39 in CNY-cents-equivalent allocates exactly", () => {
    const r = allocateHaulCosts({
      finalFreightCadCents: cents(HAULS.haul1.freightInitialFen),
      servicesCadCents: cents(HAULS.haul1.servicesTotalFen),
      otherDirectCostsCents: cents(0),
      units: haul1Units,
    });
    expect(r.orders.reduce((a, o) => a + o.freightCents + o.servicesCents, 0)).toBe(HAULS.haul1.totalFen);
  });
  it("shares sum to exactly 1 when representable (equal thirds are the only inexact case)", () => {
    const r = allocateHaulCosts({ ...costs, units: [{ orderId: "a", warehouseWeightG: g(1) }, { orderId: "b", warehouseWeightG: g(3) }] });
    expect(r.orders.map((o) => o.share)).toEqual(["0.25", "0.75"]);
  });
  it("splits an order's multiple units into one allocation, in first-appearance order", () => {
    const r = allocateHaulCosts({
      ...costs,
      units: [
        { orderId: "b", warehouseWeightG: g(100) },
        { orderId: "a", warehouseWeightG: g(100) },
        { orderId: "b", warehouseWeightG: g(200) },
      ],
    });
    expect(r.orders.map((o) => [o.orderId, o.weightG])).toEqual([["b", 300], ["a", 100]]);
    expect(r.orders.map((o) => o.freightCents)).toEqual([3750, 1250]);
  });
  it("ties go to the earlier order", () => {
    const r = allocateHaulCosts({
      finalFreightCadCents: cents(100),
      servicesCadCents: cents(1),
      otherDirectCostsCents: cents(2),
      units: ["a", "b", "c"].map((orderId) => ({ orderId, warehouseWeightG: g(500) })),
    });
    expect(r.orders.map((o) => o.freightCents)).toEqual([34, 33, 33]);
    expect(r.orders.map((o) => o.servicesCents)).toEqual([1, 0, 0]);
    expect(r.orders.map((o) => o.otherCents)).toEqual([1, 1, 0]);
  });
  it("zero-weight orders receive nothing; zero totals allocate zero", () => {
    const r = allocateHaulCosts({
      finalFreightCadCents: cents(0),
      servicesCadCents: cents(0),
      otherDirectCostsCents: cents(0),
      units: [{ orderId: "a", warehouseWeightG: g(0) }, { orderId: "b", warehouseWeightG: g(10) }],
    });
    expect(r.orders.map((o) => o.freightCents + o.servicesCents + o.otherCents)).toEqual([0, 0]);
    const s = allocateHaulCosts({ ...costs, units: [{ orderId: "a", warehouseWeightG: g(0) }, { orderId: "b", warehouseWeightG: g(10) }] });
    expect(s.orders[0]).toMatchObject({ freightCents: 0, servicesCents: 0, otherCents: 0 });
    expect(s.orders[1]).toMatchObject({ freightCents: 5000, share: "1" });
  });
  it("empty units or zero total weight -> EMPTY_ALLOCATION", () => {
    expect(code(() => allocateHaulCosts({ ...costs, units: [] }))).toBe("EMPTY_ALLOCATION");
    expect(code(() => allocateHaulCosts({ ...costs, units: [{ orderId: "a", warehouseWeightG: g(0) }] }))).toBe("EMPTY_ALLOCATION");
  });
  it("rejects negative costs and weights", () => {
    const units = [{ orderId: "a", warehouseWeightG: g(1) }];
    expect(code(() => allocateHaulCosts({ ...costs, finalFreightCadCents: cents(-1), units }))).toBe("INVALID_INPUT");
    expect(code(() => allocateHaulCosts({ ...costs, servicesCadCents: cents(-1), units }))).toBe("INVALID_INPUT");
    expect(code(() => allocateHaulCosts({ ...costs, otherDirectCostsCents: cents(-1), units }))).toBe("INVALID_INPUT");
    expect(code(() => allocateHaulCosts({ ...costs, units: [{ orderId: "a", warehouseWeightG: -1 as ReturnType<typeof g> }] }))).toBe("INVALID_INPUT");
  });
  it("property: every component sums exactly and is non-negative (500 seeded cases)", () => {
    const rng = makeRng(4242);
    for (let i = 0; i < 500; i++) {
      const units = Array.from({ length: rng.int(1, 15) }, (_, k) => ({
        orderId: `o${rng.int(0, 7)}-${k % 8}`,
        warehouseWeightG: g(rng.int(0, 5) === 0 ? 0 : rng.int(1, 20000)),
      }));
      if (units.every((u) => u.warehouseWeightG === 0)) units[0] = { ...units[0]!, warehouseWeightG: g(1) };
      const input = {
        finalFreightCadCents: cents(rng.int(0, 2_000_000)),
        servicesCadCents: cents(rng.int(0, 200_000)),
        otherDirectCostsCents: cents(rng.int(0, 100_000)),
        units,
      };
      const r = allocateHaulCosts(input);
      expect(r.orders.reduce((a, o) => a + o.freightCents, 0)).toBe(input.finalFreightCadCents);
      expect(r.orders.reduce((a, o) => a + o.servicesCents, 0)).toBe(input.servicesCadCents);
      expect(r.orders.reduce((a, o) => a + o.otherCents, 0)).toBe(input.otherDirectCostsCents);
      expect(r.orders.reduce((a, o) => a + o.weightG, 0)).toBe(r.totalWeightG);
      for (const o of r.orders) {
        expect(Math.min(o.freightCents, o.servicesCents, o.otherCents)).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
