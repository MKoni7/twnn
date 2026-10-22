import type { CostCurrency, DomesticAllocationMethod, SavingsIndicator, ValueTier, WeightSource } from "./enums";
import type { Cents, DecimalString, Fen, Grams, Rate } from "./money";
import type { FxSettings, PricingSettings, ShippingSettings } from "./settings";

// Engine contract (docs/PRICING_ENGINE.md, docs/SHIPPING_ENGINE.md). Implemented as pure
// functions in src/domain/{money,fx,pricing,shipping,profit}; each module exports a
// constant typed with the matching `*Fn` type below, e.g.
//   export const acquisitionCost: AcquisitionCostFn = (input) => { ... };
//
// Rules for every function:
// - No I/O, no clock, no randomness. Inputs are validated values; invalid inputs throw
//   EngineError (programming errors, not user-facing validation).
// - Rounding happens only where the docs define it (PRICING_ENGINE §9); exact
//   intermediates are returned as DecimalString.
// - `breakdown` holds labelled intermediate values (decimal text) for the admin
//   display and audit snapshots. Keys are stable camelCase names.

export type Breakdown = Readonly<Record<string, string>>;

export const ENGINE_ERROR_CODES = ["INVALID_INPUT", "MULTIPLIER_OUT_OF_RANGE", "EMPTY_ALLOCATION"] as const;
export type EngineErrorCode = (typeof ENGINE_ERROR_CODES)[number];

export class EngineError extends Error {
  constructor(
    readonly code: EngineErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "EngineError";
  }
}

// ── Pricing ──────────────────────────────────────────────────────────────────

/** PRICING_ENGINE §2: (CNY cost + allocated domestic CNY) × internalCnyToCad. */
export type AcquisitionInput = { costFen: Fen; domesticFen: Fen; internalCnyToCad: Rate };
export type AcquisitionResult = {
  /** Full precision, used by every downstream pricing step. */
  acquisitionCad: DecimalString;
  /** Half-up to cents, for stored snapshots and display. */
  acquisitionCents: Cents;
  breakdown: Breakdown;
};
export type AcquisitionCostFn = (input: AcquisitionInput) => AcquisitionResult;

/** PRICING_ENGINE §3: tier lookup with inclusive lower bounds (D-12). */
export type MinimumProfitInput = { acquisitionCad: DecimalString; tiers: PricingSettings["minProfitTiers"] };
export type MinimumProfitResult = { minimumProfitCents: Cents; tierFromCad: number };
export type MinimumProfitFn = (input: MinimumProfitInput) => MinimumProfitResult;

/** PRICING_ENGINE §5 rounding (D-01: always up; exact multiples unchanged). */
export type RoundSellingPriceInput = { rawCad: DecimalString; rounding: PricingSettings["rounding"] };
export type RoundSellingPriceResult = { priceCents: Cents; stepCad: number };
export type RoundSellingPriceFn = (input: RoundSellingPriceInput) => RoundSellingPriceResult;

/** PRICING_ENGINE §5 full recommended-price pipeline for one quality tier. */
export type RecommendedPriceInput = {
  costFen: Fen;
  domesticFen: Fen;
  valueTier: ValueTier;
  fx: Pick<FxSettings, "internalCnyToCad">;
  pricing: PricingSettings;
};
export type RecommendedPriceResult = {
  acquisitionCad: DecimalString;
  acquisitionCents: Cents;
  minimumProfitCents: Cents;
  markupRate: Rate;
  percentageProfitCad: DecimalString;
  recommendedProfitCad: DecimalString;
  rawPriceCad: DecimalString;
  recommendedPriceCents: Cents;
  breakdown: Breakdown;
};
export type RecommendedPriceFn = (input: RecommendedPriceInput) => RecommendedPriceResult;

/** PRICING_ENGINE §5 manual override: warnings only, saving is still allowed. */
export type OverrideWarning = "BELOW_MIN_PROFIT" | "BELOW_COST";
export type EvaluateOverrideInput = {
  overridePriceCents: Cents;
  acquisitionCad: DecimalString;
  minimumProfitCents: Cents;
};
export type EvaluateOverrideResult = {
  warnings: OverrideWarning[];
  /** Override − acquisition, half-up to cents; signed. */
  marginCents: Cents;
  breakdown: Breakdown;
};
export type EvaluateOverrideFn = (input: EvaluateOverrideInput) => EvaluateOverrideResult;

/** PRICING_ENGINE §6 (internal only). `comparableRetailCents` null → indicator "unknown". */
export type SavingsIndicatorInput = {
  comparableRetailCents: Cents | null;
  effectivePriceCents: Cents;
  standaloneLogisticsCents: Cents;
  thresholds: PricingSettings["savingsThresholds"];
};
export type SavingsIndicatorResult = {
  indicator: SavingsIndicator;
  estimatedCustomerTotalCents: Cents;
  /** Signed; null when comparable retail is unknown. */
  savingsCents: Cents | null;
  savingsRate: DecimalString | null;
  breakdown: Breakdown;
};
export type SavingsIndicatorFn = (input: SavingsIndicatorInput) => SavingsIndicatorResult;

/**
 * PRICING_ENGINE §7 (D-09). Allocates a supplier order's domestic freight across its lines
 * in integer fen with the largest-remainder method; allocations sum exactly to the total.
 * Proportional weights = unitCostFen × quantity; equal weights = quantity (per unit).
 * Ties in remainders go to the earlier line. Proportional with all-zero costs falls back
 * to equal and sets `fellBackToEqual`. Empty `lines` throws EMPTY_ALLOCATION.
 */
export type DomesticAllocationInput = {
  totalDomesticFen: Fen;
  method: DomesticAllocationMethod;
  lines: { key: string; unitCostFen: Fen; quantity: number }[];
};
export type DomesticAllocationResult = {
  allocations: { key: string; allocatedFen: Fen }[];
  fellBackToEqual: boolean;
  breakdown: Breakdown;
};
export type AllocateDomesticFreightFn = (input: DomesticAllocationInput) => DomesticAllocationResult;

// ── FX ───────────────────────────────────────────────────────────────────────

/** PRICING_ENGINE §1: CAD = USD × usdCadMarketRate × bankFxMultiplier (never USD × multiplier alone). */
export type UsdQuoteToCadInput = { usdCents: Cents; usdCadMarketRate: Rate; bankFxMultiplier: Rate };
export type UsdQuoteToCadResult = {
  cadCents: Cents;
  effectiveRate: DecimalString;
  breakdown: Breakdown;
};
export type UsdQuoteToCadFn = (input: UsdQuoteToCadInput) => UsdQuoteToCadResult;

// ── Shipping ─────────────────────────────────────────────────────────────────

/** SHIPPING_ENGINE §2: first available of actual → variant → product → category. */
export type ResolveUnitWeightInput = {
  actualWarehouseG: Grams | null;
  variantOverrideG: Grams | null;
  productEstimatedG: Grams | null;
  categoryDefaultG: Grams | null;
};
export type ResolveUnitWeightResult =
  | { ok: true; grams: Grams; source: WeightSource }
  | { ok: false; issue: "WEIGHT_MISSING" };
export type ResolveUnitWeightFn = (input: ResolveUnitWeightInput) => ResolveUnitWeightResult;

/** SHIPPING_ENGINE §3 (D-25): minimum once per order request; result half-up to whole dollars. */
export type StandardLogisticsInput = {
  lines: { unitWeightG: Grams; quantity: number }[];
  shipping: Pick<ShippingSettings, "standardRateCadPerKg" | "standardMinimumCad">;
};
export type StandardLogisticsResult = {
  estimateCents: Cents;
  totalWeightG: Grams;
  rawCad: DecimalString;
  minimumApplied: boolean;
  breakdown: Breakdown;
};
export type StandardLogisticsEstimateFn = (input: StandardLogisticsInput) => StandardLogisticsResult;

/** SHIPPING_ENGINE §4: one unit; `bestValueCombined` when the minimum dominates. */
export type StandaloneEstimateInput = {
  unitWeightG: Grams;
  shipping: Pick<ShippingSettings, "standardRateCadPerKg" | "standardMinimumCad">;
};
export type StandaloneEstimateResult = { estimateCents: Cents; bestValueCombined: boolean; breakdown: Breakdown };
export type StandaloneEstimateFn = (input: StandaloneEstimateInput) => StandaloneEstimateResult;

/**
 * SHIPPING_ENGINE §5: actual route cost CAD × multiplier within [min, max] (else
 * MULTIPLIER_OUT_OF_RANGE). Charge is half-up to cents; the admin confirms it in the quote.
 */
export type PriorityShippingInput = {
  routeCostCents: Cents;
  multiplier: Rate;
  shipping: Pick<ShippingSettings, "priorityMultiplierMin" | "priorityMultiplierMax">;
};
export type PriorityShippingResult = { chargeCents: Cents; breakdown: Breakdown };
export type PriorityShippingChargeFn = (input: PriorityShippingInput) => PriorityShippingResult;

/** SHIPPING_ENGINE §6 (reference only): L × W × H / divisor, half-up to grams. */
export type VolumetricWeightInput = {
  lengthCm: DecimalString;
  widthCm: DecimalString;
  heightCm: DecimalString;
  divisor: number;
};
export type VolumetricWeightResult = { volumetricG: Grams; breakdown: Breakdown };
export type VolumetricWeightFn = (input: VolumetricWeightInput) => VolumetricWeightResult;

/**
 * SHIPPING_ENGINE §6: final = initial − refund in the haul currency (minor units:
 * fen for CNY, cents for USD). `fxToCad` is the haul's actual CNY→CAD rate, or for USD
 * market × bank multiplier; null → `finalCadCents` null and `incomplete` true.
 */
export type HaulFinalFreightInput = {
  currency: CostCurrency;
  initialMinor: number;
  refundMinor: number;
  fxToCad: Rate | null;
};
export type HaulFinalFreightResult = {
  finalMinor: number;
  finalCadCents: Cents | null;
  incomplete: boolean;
  breakdown: Breakdown;
};
export type HaulFinalFreightFn = (input: HaulFinalFreightInput) => HaulFinalFreightResult;

/**
 * SHIPPING_ENGINE §6 (D-11): share = order's unit warehouse weight / sum over the haul.
 * Each cost component is allocated separately in cents by largest remainder (ties →
 * earlier order in input order), so each component sums exactly to its total.
 * Empty `units` or zero total weight throws EMPTY_ALLOCATION.
 */
export type AllocateHaulCostsInput = {
  finalFreightCadCents: Cents;
  servicesCadCents: Cents;
  otherDirectCostsCents: Cents;
  units: { orderId: string; warehouseWeightG: Grams }[];
};
export type HaulOrderAllocation = {
  orderId: string;
  weightG: Grams;
  share: DecimalString;
  freightCents: Cents;
  servicesCents: Cents;
  otherCents: Cents;
};
export type AllocateHaulCostsResult = { orders: HaulOrderAllocation[]; totalWeightG: Grams; breakdown: Breakdown };
export type AllocateHaulCostsFn = (input: AllocateHaulCostsInput) => AllocateHaulCostsResult;

// ── Profit ───────────────────────────────────────────────────────────────────

/** PRICING_ENGINE §8 expected profit at quote time. Adjustments are signed. */
export type ExpectedProfitInput = {
  lines: { unitPriceCents: Cents; estUnitAcquisitionCents: Cents; estUnitWeightG: Grams; quantity: number }[];
  customerLogisticsCents: Cents;
  adjustmentsCents: Cents;
  estimatedFreightCostCadPerKg: number;
};
export type ExpectedProfitResult = {
  expectedProductProfitCents: Cents;
  estimatedAllocatedFreightCents: Cents;
  expectedShippingProfitCents: Cents;
  expectedGrossProfitCents: Cents;
  breakdown: Breakdown;
};
export type ExpectedProfitFn = (input: ExpectedProfitInput) => ExpectedProfitResult;

/**
 * PRICING_ENGINE §8 actual profit. Each purchasing line is one purchasing_batch_items row
 * (an order item may span several). Any null input is listed in `missing` and contributes
 * nothing — it is never replaced by an estimate — and `incomplete` is true.
 */
export type ActualProfitInput = {
  /** Σ payments − refunds. */
  revenueCents: Cents;
  purchasingLines: {
    key: string;
    quantity: number;
    actualUnitCostFen: Fen | null;
    allocatedDomesticFen: Fen | null;
    batchCnyToCadRate: Rate | null;
  }[];
  haulAllocations: {
    haulId: string;
    freightCents: Cents | null;
    servicesCents: Cents | null;
    otherCents: Cents | null;
  }[];
  orderOtherDirectCostsCents: Cents;
};
export type ActualProfitResult = {
  incomplete: boolean;
  missing: string[];
  revenueCents: Cents;
  acquisitionCents: Cents;
  freightCents: Cents;
  servicesCents: Cents;
  otherCostsCents: Cents;
  grossProfitCents: Cents;
  breakdown: Breakdown;
};
export type ActualProfitFn = (input: ActualProfitInput) => ActualProfitResult;
