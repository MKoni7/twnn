import { z } from "zod";

// Schema for settings_versions.data (docs/PRICING_ENGINE.md §10, docs/SHIPPING_ENGINE.md §8).
// Amounts are CAD dollars and rates are plain numbers because admins edit this JSON;
// the engine converts them with `rate()` / decimal.js and never does float money math.

const positive = z.number().positive().finite();
const fraction = z.number().min(0).max(1);

export const FxSettingsSchema = z.strictObject({
  /** Product pricing only (LOCKED concept, editable value). */
  internalCnyToCad: positive,
  /** USD shipping quotes: CAD = USD × usdCadMarketRate × bankFxMultiplier. */
  usdCadMarketRate: positive,
  bankFxMultiplier: positive,
});

export const MinProfitTierSchema = z.strictObject({
  /** Lower bound (inclusive) of acquisition cost in CAD. */
  fromCad: z.number().min(0),
  profitCad: z.number().min(0),
});

export const RoundingSettingsSchema = z.strictObject({
  /** Fixed to "ceil" by D-01; the field exists so a future decision needs no migration. */
  mode: z.literal("ceil"),
  thresholdCad: positive,
  belowStepCad: positive,
  aboveStepCad: positive,
});

export const PricingSettingsSchema = z.strictObject({
  minProfitTiers: z
    .array(MinProfitTierSchema)
    .min(1)
    .refine((t) => t[0]?.fromCad === 0, "first tier must start at 0")
    .refine((t) => t.every((x, i) => i === 0 || x.fromCad > t[i - 1]!.fromCad), "tiers must be strictly ascending"),
  valueTierMarkups: z.strictObject({
    basic: fraction,
    standard: fraction,
    strong_value: fraction,
    premium_opportunity: fraction,
  }),
  rounding: RoundingSettingsSchema,
  savingsThresholds: z
    .strictObject({ strong: fraction, moderate: fraction })
    .refine((s) => s.strong > s.moderate, "strong threshold must exceed moderate"),
});

export const ShippingSettingsSchema = z
  .strictObject({
    standardRateCadPerKg: positive,
    standardMinimumCad: z.number().min(0),
    /** APPROVED D-06: internal freight cost estimate for expected shipping profit. */
    estimatedFreightCostCadPerKg: positive,
    priorityMultiplierMin: z.number().min(1),
    priorityMultiplierMax: z.number().min(1),
    priorityMultiplierDefault: z.number().min(1),
    volumetricDivisor: positive,
    /** Provisional reference weights; category defaults on `categories.default_weight_g` are seeded from these. */
    defaultWeightsG: z.record(z.string().min(1), z.number().int().positive()),
  })
  .refine(
    (s) => s.priorityMultiplierMin <= s.priorityMultiplierDefault && s.priorityMultiplierDefault <= s.priorityMultiplierMax,
    "priority multipliers must satisfy min ≤ default ≤ max",
  );

export const SettingsSchema = z.strictObject({
  fx: FxSettingsSchema,
  pricing: PricingSettingsSchema,
  shipping: ShippingSettingsSchema,
  storefront: z.strictObject({
    /** APPROVED D-14: "Under $50" uses the lowest active tier effective price, excluding logistics. */
    underPriceThresholdCad: positive,
  }),
  quotes: z.strictObject({
    /** PROPOSED D-P1 / OPEN D-O3 (owner to confirm). */
    expiryDays: z.number().int().min(1).max(90),
  }),
});

export type FxSettings = z.infer<typeof FxSettingsSchema>;
export type PricingSettings = z.infer<typeof PricingSettingsSchema>;
export type ShippingSettings = z.infer<typeof ShippingSettingsSchema>;
export type Settings = z.infer<typeof SettingsSchema>;

/** Seed for settings_versions row 1 — must equal PRICING_ENGINE.md §10 and SHIPPING_ENGINE.md §8 exactly. */
export const DEFAULT_SETTINGS: Settings = {
  fx: { internalCnyToCad: 0.245, usdCadMarketRate: 1.3857, bankFxMultiplier: 1.0388 },
  pricing: {
    minProfitTiers: [
      { fromCad: 0, profitCad: 3 },
      { fromCad: 15, profitCad: 5 },
      { fromCad: 40, profitCad: 8 },
      { fromCad: 80, profitCad: 12 },
    ],
    valueTierMarkups: { basic: 0.2, standard: 0.25, strong_value: 0.3, premium_opportunity: 0.35 },
    rounding: { mode: "ceil", thresholdCad: 20, belowStepCad: 1, aboveStepCad: 5 },
    savingsThresholds: { strong: 0.3, moderate: 0.15 },
  },
  shipping: {
    standardRateCadPerKg: 30,
    standardMinimumCad: 10,
    estimatedFreightCostCadPerKg: 26.32,
    priorityMultiplierMin: 1.1,
    priorityMultiplierMax: 1.15,
    priorityMultiplierDefault: 1.15,
    volumetricDivisor: 6000,
    defaultWeightsG: { tshirt: 365, hoodie: 830, shoes_no_box: 1320 },
  },
  storefront: { underPriceThresholdCad: 50 },
  quotes: { expiryDays: 7 },
};
