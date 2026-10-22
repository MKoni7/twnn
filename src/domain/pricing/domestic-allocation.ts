import { EngineError, type AllocateDomesticFreightFn } from "@/contracts/engine";
import { fen } from "@/contracts/money";
import { assertNonNegInt, assertPositiveInt, D, invalid, largestRemainder } from "../money";

/**
 * PRICING_ENGINE §7 / D-09 / D-P12: supplier-order domestic freight over lines, integer fen,
 * largest remainder. Proportional weights = unitCostFen x quantity; equal weights = quantity.
 */
export const allocateDomesticFreight: AllocateDomesticFreightFn = ({ totalDomesticFen, method, lines }) => {
  assertNonNegInt(totalDomesticFen, "totalDomesticFen");
  if (lines.length === 0) throw new EngineError("EMPTY_ALLOCATION", "supplier order has no lines");
  const keys = new Set<string>();
  for (const line of lines) {
    assertNonNegInt(line.unitCostFen, `unitCostFen[${line.key}]`);
    assertPositiveInt(line.quantity, `quantity[${line.key}]`);
    if (keys.has(line.key)) invalid(`duplicate line key: ${line.key}`);
    keys.add(line.key);
  }
  const equalWeights = lines.map((l) => new D(l.quantity));
  const proportionalWeights = lines.map((l) => new D(l.unitCostFen).times(l.quantity));
  const zeroCosts = method === "proportional" && proportionalWeights.every((w) => w.isZero());
  const useProportional = method === "proportional" && !zeroCosts;
  const weights = useProportional ? proportionalWeights : equalWeights;
  const shares = largestRemainder(totalDomesticFen, weights);
  return {
    allocations: lines.map((l, i) => ({ key: l.key, allocatedFen: fen(shares[i]!) })),
    fellBackToEqual: zeroCosts,
    breakdown: {
      method,
      effectiveMethod: useProportional ? "proportional" : "equal",
      totalDomesticFen: String(totalDomesticFen),
      totalWeight: weights.reduce((a, w) => a.plus(w), new D(0)).toFixed(),
      lineCount: String(lines.length),
      allocatedSumFen: String(shares.reduce((a, b) => a + b, 0)),
    },
  };
};
