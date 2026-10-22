import type {
  PriorityShippingChargeFn,
  ResolveUnitWeightFn,
  StandaloneEstimateFn,
  StandardLogisticsEstimateFn,
  VolumetricWeightFn,
} from "@/contracts/engine";
import { EngineError } from "@/contracts/engine";
import type { WeightSource } from "@/contracts/enums";
import { grams } from "@/contracts/money";
import {
  assertNonNegInt,
  assertPositive,
  assertPositiveInt,
  D,
  dec,
  invalid,
  roundHalfUp,
  str,
  toCentsHalfUp,
  toWholeDollarCentsHalfUp,
  centsToDollars,
} from "../money";

/** SHIPPING_ENGINE §2: first available of actual -> variant -> product -> category. */
export const resolveUnitWeight: ResolveUnitWeightFn = (input) => {
  const candidates: [WeightSource, number | null][] = [
    ["actual", input.actualWarehouseG],
    ["variant", input.variantOverrideG],
    ["product", input.productEstimatedG],
    ["category", input.categoryDefaultG],
  ];
  for (const [source, value] of candidates) {
    if (value !== null) {
      assertNonNegInt(value, `${source} weight`);
      return { ok: true, grams: grams(value), source };
    }
  }
  return { ok: false, issue: "WEIGHT_MISSING" };
};

type StandardShipping = Parameters<StandardLogisticsEstimateFn>[0]["shipping"];

/** Shared by the cart estimate and the single-unit estimate: MAX(minimum, kg x rate), whole dollars half-up. */
function standardEstimate(totalG: number, shipping: StandardShipping) {
  const rateCadPerKg = dec(shipping.standardRateCadPerKg);
  const minimum = dec(shipping.standardMinimumCad);
  assertPositive(rateCadPerKg, "standardRateCadPerKg");
  if (minimum.lt(0)) invalid("standardMinimumCad must be >= 0");
  const totalKg = new D(totalG).div(1000);
  const raw = totalKg.times(rateCadPerKg);
  const minimumApplied = raw.lt(minimum);
  const chosen = minimumApplied ? minimum : raw;
  return {
    estimateCents: toWholeDollarCentsHalfUp(chosen),
    rawCad: raw,
    minimumApplied,
    minimum,
    breakdown: {
      totalWeightG: String(totalG),
      totalWeightKg: str(totalKg),
      standardRateCadPerKg: str(rateCadPerKg),
      standardMinimumCad: str(minimum),
      rawCad: str(raw),
      minimumApplied: String(minimumApplied),
      chosenCad: str(chosen),
      estimateCad: str(centsToDollars(toWholeDollarCentsHalfUp(chosen))),
    },
  };
}

/** SHIPPING_ENGINE §3 / D-25: minimum once per order request; result half-up to whole dollars. */
export const standardLogisticsEstimate: StandardLogisticsEstimateFn = ({ lines, shipping }) => {
  if (lines.length === 0) return invalid("standard logistics needs at least one line");
  let totalG = 0;
  for (const line of lines) {
    assertNonNegInt(line.unitWeightG, "unitWeightG");
    assertPositiveInt(line.quantity, "quantity");
    totalG += line.unitWeightG * line.quantity;
  }
  assertNonNegInt(totalG, "totalWeightG");
  const result = standardEstimate(totalG, shipping);
  return {
    estimateCents: result.estimateCents,
    totalWeightG: grams(totalG),
    rawCad: str(result.rawCad),
    minimumApplied: result.minimumApplied,
    breakdown: { ...result.breakdown, lineCount: String(lines.length) },
  };
};

/** SHIPPING_ENGINE §4: one unit; best-value flag when the minimum strictly dominates. */
export const standaloneEstimate: StandaloneEstimateFn = ({ unitWeightG, shipping }) => {
  assertNonNegInt(unitWeightG, "unitWeightG");
  const result = standardEstimate(unitWeightG, shipping);
  const bestValueCombined = result.minimum.gt(result.rawCad);
  return {
    estimateCents: result.estimateCents,
    bestValueCombined,
    breakdown: { ...result.breakdown, bestValueCombined: String(bestValueCombined) },
  };
};

/** SHIPPING_ENGINE §5 / D-P11: route cost CAD x multiplier within [min, max], half-up to cents. */
export const priorityShippingCharge: PriorityShippingChargeFn = ({ routeCostCents, multiplier, shipping }) => {
  assertNonNegInt(routeCostCents, "routeCostCents");
  const m = dec(multiplier);
  const min = dec(shipping.priorityMultiplierMin);
  const max = dec(shipping.priorityMultiplierMax);
  if (m.lt(min) || m.gt(max)) {
    throw new EngineError("MULTIPLIER_OUT_OF_RANGE", `priority multiplier ${str(m)} outside [${str(min)}, ${str(max)}]`);
  }
  const route = centsToDollars(routeCostCents);
  const charge = route.times(m);
  return {
    chargeCents: toCentsHalfUp(charge),
    breakdown: {
      routeCostCad: str(route),
      multiplier: str(m),
      multiplierMin: str(min),
      multiplierMax: str(max),
      chargeCadExact: str(charge),
    },
  };
};

/** SHIPPING_ENGINE §6 (reference only): L x W x H / divisor kg, half-up to grams. */
export const volumetricWeight: VolumetricWeightFn = ({ lengthCm, widthCm, heightCm, divisor }) => {
  const l = dec(lengthCm);
  const w = dec(widthCm);
  const h = dec(heightCm);
  const div = dec(divisor);
  assertPositive(l, "lengthCm");
  assertPositive(w, "widthCm");
  assertPositive(h, "heightCm");
  assertPositive(div, "divisor");
  const volume = l.times(w).times(h);
  const kg = volume.div(div);
  return {
    volumetricG: grams(roundHalfUp(kg.times(1000)).toNumber()),
    breakdown: { volumeCm3: str(volume), divisor: str(div), volumetricKg: str(kg) },
  };
};
