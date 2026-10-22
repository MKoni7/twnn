import { describe, expect, it } from "vitest";
import { EngineError } from "@/contracts/engine";
import { fen } from "@/contracts/money";
import { makeRng } from "../../../tests/fixtures/handoff-examples";
import { allocateDomesticFreight } from "./domestic-allocation";

const line = (key: string, unitCostFen: number, quantity: number) => ({ key, unitCostFen: fen(unitCostFen), quantity });
const fens = (r: ReturnType<typeof allocateDomesticFreight>) => r.allocations.map((a) => a.allocatedFen);
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof EngineError ? e.code : "OTHER";
  }
  return "NONE";
};

describe("allocateDomesticFreight", () => {
  it("proportional: cost-weighted shares sum exactly", () => {
    const r = allocateDomesticFreight({
      totalDomesticFen: fen(1000),
      method: "proportional",
      lines: [line("a", 12000, 1), line("b", 7200, 1)],
    });
    // 1000 x 12000/19200 = 625 ; 1000 x 7200/19200 = 375
    expect(fens(r)).toEqual([625, 375]);
    expect(r.fellBackToEqual).toBe(false);
    expect(r.breakdown).toMatchObject({ effectiveMethod: "proportional", totalWeight: "19200", allocatedSumFen: "1000" });
  });
  it("proportional: quantity multiplies the weight", () => {
    const r = allocateDomesticFreight({
      totalDomesticFen: fen(900),
      method: "proportional",
      lines: [line("a", 1000, 2), line("b", 1000, 1)],
    });
    expect(fens(r)).toEqual([600, 300]);
  });
  it("proportional: largest remainder, ties go to the earlier line", () => {
    const r = allocateDomesticFreight({
      totalDomesticFen: fen(100),
      method: "proportional",
      lines: [line("a", 100, 1), line("b", 100, 1), line("c", 100, 1)],
    });
    expect(fens(r)).toEqual([34, 33, 33]);
  });
  it("proportional: remainder goes to the largest fractional part", () => {
    // quotas 10 x [1,1,8]/10 -> 1,1,8 exact; 7 x [5,3,2]/10 -> 3.5,2.1,1.4 -> 3,2,1 + 1 leftover to .5 -> [4,2,1]
    expect(
      fens(allocateDomesticFreight({ totalDomesticFen: fen(7), method: "proportional", lines: [line("a", 5, 1), line("b", 3, 1), line("c", 2, 1)] })),
    ).toEqual([4, 2, 1]);
  });
  it("equal: per unit, quantity counts as that many units", () => {
    const r = allocateDomesticFreight({
      totalDomesticFen: fen(1000),
      method: "equal",
      lines: [line("a", 99999, 1), line("b", 1, 3)],
    });
    expect(fens(r)).toEqual([250, 750]);
    expect(r.fellBackToEqual).toBe(false);
    expect(r.breakdown.effectiveMethod).toBe("equal");
  });
  it("equal: indivisible total uses largest remainder with earlier-line ties", () => {
    const r = allocateDomesticFreight({
      totalDomesticFen: fen(10),
      method: "equal",
      lines: [line("a", 1, 1), line("b", 1, 1), line("c", 1, 1)],
    });
    expect(fens(r)).toEqual([4, 3, 3]);
  });
  it("proportional with all-zero costs falls back to equal and says so", () => {
    const r = allocateDomesticFreight({
      totalDomesticFen: fen(500),
      method: "proportional",
      lines: [line("a", 0, 1), line("b", 0, 3)],
    });
    expect(r.fellBackToEqual).toBe(true);
    expect(fens(r)).toEqual([125, 375]);
    expect(r.breakdown).toMatchObject({ method: "proportional", effectiveMethod: "equal" });
  });
  it("a zero-cost line next to a costed one gets nothing (no fallback)", () => {
    const r = allocateDomesticFreight({
      totalDomesticFen: fen(500),
      method: "proportional",
      lines: [line("a", 0, 1), line("b", 100, 1)],
    });
    expect(r.fellBackToEqual).toBe(false);
    expect(fens(r)).toEqual([0, 500]);
  });
  it("zero total allocates zero", () => {
    const r = allocateDomesticFreight({ totalDomesticFen: fen(0), method: "equal", lines: [line("a", 1, 1), line("b", 1, 1)] });
    expect(fens(r)).toEqual([0, 0]);
  });
  it("keeps line keys in input order", () => {
    const r = allocateDomesticFreight({ totalDomesticFen: fen(10), method: "equal", lines: [line("z", 1, 1), line("a", 1, 1)] });
    expect(r.allocations.map((a) => a.key)).toEqual(["z", "a"]);
  });
  it("empty lines -> EMPTY_ALLOCATION", () => {
    expect(code(() => allocateDomesticFreight({ totalDomesticFen: fen(10), method: "equal", lines: [] }))).toBe("EMPTY_ALLOCATION");
  });
  it("rejects invalid inputs", () => {
    const ok = [line("a", 1, 1)];
    expect(code(() => allocateDomesticFreight({ totalDomesticFen: fen(-1), method: "equal", lines: ok }))).toBe("INVALID_INPUT");
    expect(code(() => allocateDomesticFreight({ totalDomesticFen: fen(1), method: "equal", lines: [line("a", -1, 1)] }))).toBe("INVALID_INPUT");
    expect(code(() => allocateDomesticFreight({ totalDomesticFen: fen(1), method: "equal", lines: [line("a", 1, 0)] }))).toBe("INVALID_INPUT");
    expect(code(() => allocateDomesticFreight({ totalDomesticFen: fen(1), method: "equal", lines: [line("a", 1, 1.5)] }))).toBe("INVALID_INPUT");
    expect(code(() => allocateDomesticFreight({ totalDomesticFen: fen(1), method: "equal", lines: [line("a", 1, 1), line("a", 1, 1)] }))).toBe("INVALID_INPUT");
  });
  it("property: always sums exactly to the total and is non-negative (500 seeded cases)", () => {
    const rng = makeRng(77);
    for (let i = 0; i < 500; i++) {
      const lines = Array.from({ length: rng.int(1, 10) }, (_, k) =>
        line(`l${k}`, rng.int(0, 5) === 0 ? 0 : rng.int(1, 200000), rng.int(1, 12)),
      );
      const total = rng.int(0, 500000);
      for (const method of ["proportional", "equal"] as const) {
        const r = allocateDomesticFreight({ totalDomesticFen: fen(total), method, lines });
        expect(r.allocations).toHaveLength(lines.length);
        expect(fens(r).reduce((a, b) => a + b, 0)).toBe(total);
        for (const f of fens(r)) expect(f).toBeGreaterThanOrEqual(0);
        expect(r.breakdown.allocatedSumFen).toBe(String(total));
      }
    }
  });
});
