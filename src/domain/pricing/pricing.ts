import type {
  AcquisitionCostFn,
  EvaluateOverrideFn,
  MinimumProfitFn,
  OverrideWarning,
  RecommendedPriceFn,
  RoundSellingPriceFn,
  SavingsIndicatorFn,
} from "@/contracts/engine";
import type { SavingsIndicator } from "@/contracts/enums";
import { cents, rate } from "@/contracts/money";
import {
  assertNonNegInt,
  assertNonNegative,
  assertPositive,
  ceilToStep,
  centsToDollars,
  D,
  dec,
  fenToYuan,
  invalid,
  str,
  toCentsHalfUp,
  toMinorHalfUp,
} from "../money";

/** PRICING_ENGINE §2: (CNY cost + allocated domestic CNY) x internalCnyToCad; cents are half-up. */
export const acquisitionCost: AcquisitionCostFn = ({ costFen, domesticFen, internalCnyToCad }) => {
  assertNonNegInt(costFen, "costFen");
  assertNonNegInt(domesticFen, "domesticFen");
  const fx = dec(internalCnyToCad);
  assertPositive(fx, "internalCnyToCad");
  const costCny = fenToYuan(costFen);
  const domesticCny = fenToYuan(domesticFen);
  const totalCny = costCny.plus(domesticCny);
  const acquisition = totalCny.times(fx);
  return {
    acquisitionCad: str(acquisition),
    acquisitionCents: toCentsHalfUp(acquisition),
    breakdown: {
      costCny: str(costCny),
      domesticCny: str(domesticCny),
      totalCny: str(totalCny),
      internalCnyToCad: str(fx),
      acquisitionCad: str(acquisition),
    },
  };
};

/** PRICING_ENGINE §3 / D-12: tier whose inclusive lower bound is the greatest one <= acquisition. */
export const minimumProfit: MinimumProfitFn = ({ acquisitionCad, tiers }) => {
  const acquisition = dec(acquisitionCad);
  assertNonNegative(acquisition, "acquisitionCad");
  let match: (typeof tiers)[number] | undefined;
  for (const tier of tiers) {
    if (acquisition.gte(dec(tier.fromCad)) && (match === undefined || tier.fromCad > match.fromCad)) match = tier;
  }
  if (match === undefined) return invalid("no minimum-profit tier covers the acquisition cost");
  return { minimumProfitCents: toCentsHalfUp(dec(match.profitCad)), tierFromCad: match.fromCad };
};

/** PRICING_ENGINE §5 / D-01: always round up; exact multiples unchanged. */
export const roundSellingPrice: RoundSellingPriceFn = ({ rawCad, rounding }) => {
  const raw = dec(rawCad);
  assertNonNegative(raw, "rawCad");
  const step = raw.lt(dec(rounding.thresholdCad)) ? dec(rounding.belowStepCad) : dec(rounding.aboveStepCad);
  assertPositive(step, "rounding step");
  const minor = ceilToStep(raw, step).times(100);
  if (!minor.isInteger()) return invalid("rounding step does not produce whole cents");
  return { priceCents: cents(minor.toNumber()), stepCad: step.toNumber() };
};

/** PRICING_ENGINE §5 recommended price for one quality tier. */
export const recommendedPrice: RecommendedPriceFn = ({ costFen, domesticFen, valueTier, fx, pricing }) => {
  const acquisition = acquisitionCost({ costFen, domesticFen, internalCnyToCad: rate(fx.internalCnyToCad) });
  const minimum = minimumProfit({ acquisitionCad: acquisition.acquisitionCad, tiers: pricing.minProfitTiers });
  const markup = dec(pricing.valueTierMarkups[valueTier]);
  const acquisitionExact = dec(acquisition.acquisitionCad);
  const percentageProfit = acquisitionExact.times(markup);
  const minimumProfitCad = centsToDollars(minimum.minimumProfitCents);
  const recommendedProfit = D.max(minimumProfitCad, percentageProfit);
  const raw = acquisitionExact.plus(recommendedProfit);
  const rounded = roundSellingPrice({ rawCad: str(raw), rounding: pricing.rounding });
  return {
    acquisitionCad: acquisition.acquisitionCad,
    acquisitionCents: acquisition.acquisitionCents,
    minimumProfitCents: minimum.minimumProfitCents,
    markupRate: rate(str(markup)),
    percentageProfitCad: str(percentageProfit),
    recommendedProfitCad: str(recommendedProfit),
    rawPriceCad: str(raw),
    recommendedPriceCents: rounded.priceCents,
    breakdown: {
      ...acquisition.breakdown,
      valueTier,
      markupRate: str(markup),
      minimumProfitCad: str(minimumProfitCad),
      minimumProfitTierFromCad: String(minimum.tierFromCad),
      percentageProfitCad: str(percentageProfit),
      recommendedProfitCad: str(recommendedProfit),
      profitSource: percentageProfit.gt(minimumProfitCad) ? "percentage" : "minimum",
      rawPriceCad: str(raw),
      roundingStepCad: String(rounded.stepCad),
      recommendedPriceCad: str(centsToDollars(rounded.priceCents)),
    },
  };
};

/** PRICING_ENGINE §5 manual override: warnings only. Below cost reports both warnings. */
export const evaluateOverride: EvaluateOverrideFn = ({ overridePriceCents, acquisitionCad, minimumProfitCents }) => {
  assertNonNegInt(overridePriceCents, "overridePriceCents");
  assertNonNegInt(minimumProfitCents, "minimumProfitCents");
  const acquisition = dec(acquisitionCad);
  assertNonNegative(acquisition, "acquisitionCad");
  const override = centsToDollars(overridePriceCents);
  const floor = acquisition.plus(centsToDollars(minimumProfitCents));
  const margin = override.minus(acquisition);
  const warnings: OverrideWarning[] = [];
  if (override.lt(floor)) warnings.push("BELOW_MIN_PROFIT");
  if (override.lt(acquisition)) warnings.push("BELOW_COST");
  return {
    warnings,
    marginCents: toCentsHalfUp(margin),
    breakdown: {
      overridePriceCad: str(override),
      acquisitionCad: str(acquisition),
      minimumProfitCad: str(centsToDollars(minimumProfitCents)),
      minimumAcceptablePriceCad: str(floor),
      marginCad: str(margin),
    },
  };
};

/** PRICING_ENGINE §6 (internal only). */
export const savingsIndicator: SavingsIndicatorFn = ({
  comparableRetailCents,
  effectivePriceCents,
  standaloneLogisticsCents,
  thresholds,
}) => {
  assertNonNegInt(effectivePriceCents, "effectivePriceCents");
  assertNonNegInt(standaloneLogisticsCents, "standaloneLogisticsCents");
  const estimatedTotalCents = effectivePriceCents + standaloneLogisticsCents;
  const total = centsToDollars(estimatedTotalCents);
  const breakdown = {
    effectivePriceCad: str(centsToDollars(effectivePriceCents)),
    standaloneLogisticsCad: str(centsToDollars(standaloneLogisticsCents)),
    estimatedCustomerTotalCad: str(total),
  };
  const estimatedCustomerTotalCents = cents(estimatedTotalCents);
  if (comparableRetailCents === null) {
    return { indicator: "unknown", estimatedCustomerTotalCents, savingsCents: null, savingsRate: null, breakdown };
  }
  assertNonNegInt(comparableRetailCents, "comparableRetailCents");
  if (comparableRetailCents === 0) return invalid("comparableRetailCents must be > 0");
  const retail = centsToDollars(comparableRetailCents);
  const savings = retail.minus(total);
  const savingsRate = savings.div(retail);
  let indicator: SavingsIndicator = "weak";
  if (savingsRate.gte(dec(thresholds.strong))) indicator = "strong";
  else if (savingsRate.gte(dec(thresholds.moderate))) indicator = "moderate";
  return {
    indicator,
    estimatedCustomerTotalCents,
    savingsCents: cents(toMinorHalfUp(savings)),
    savingsRate: str(savingsRate),
    breakdown: {
      ...breakdown,
      comparableRetailCad: str(retail),
      savingsCad: str(savings),
      savingsRate: str(savingsRate),
      strongThreshold: str(dec(thresholds.strong)),
      moderateThreshold: str(dec(thresholds.moderate)),
      indicator,
    },
  };
};
