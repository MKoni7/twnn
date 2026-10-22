// Handoff numeric examples (china_sourcing_platform_handoff.md §18-41, docs/PRICING_ENGINE.md,
// docs/SHIPPING_ENGINE.md §7). Plain data only (no imports) so unit, integration and e2e tests
// can share it. Money is integer cents/fen; rates are decimal strings.

/** PRICING_ENGINE §1 reference observations (CAD per CNY), not settings. */
export const FX_OBSERVATIONS = [
  { name: "older weighted", cad: "235.34", cny: "1030", expected5dp: "0.22849" },
  { name: "older weighted 2", cad: "337.53", cny: "1474", expected5dp: "0.22899" },
  { name: "recent weighted", cad: "202.66", cny: "845", expected5dp: "0.23983" },
] as const;

export const USD_QUOTE = {
  usdCents: 10000,
  usdCadMarketRate: "1.3857",
  bankFxMultiplier: "1.0388",
  expectedCadCents: 14395,
  expectedEffectiveRate: "1.43946516",
  /** The wrong path (USD x multiplier alone) that must never match. */
  wrongMultiplierOnlyCents: 10388,
} as const;

export const ACQUISITION = {
  costFen: 13000,
  domesticFen: 500,
  internalCnyToCad: "0.245",
  expectedCad: "33.075",
  expectedCents: 3308,
} as const;

/** PRICING_ENGINE §5 rounding table plus exact-value rows. */
export const ROUNDING_TABLE = [
  { raw: "10.70", expectedCents: 1100 },
  { raw: "19.00", expectedCents: 1900 },
  { raw: "19.01", expectedCents: 2000 },
  { raw: "19.99", expectedCents: 2000 },
  { raw: "20.00", expectedCents: 2000 },
  { raw: "20.01", expectedCents: 2500 },
  { raw: "23.50", expectedCents: 2500 },
  { raw: "25.00", expectedCents: 2500 },
  { raw: "38.80", expectedCents: 4000 },
  { raw: "87.60", expectedCents: 9000 },
] as const;

/** PRICING_ENGINE §5 worked examples. */
export const REFERENCE_PRICES = [
  { name: "120 shoes", costFen: 12000, domesticFen: 1500, tier: "basic", acquisition: "33.075", rawPrice: "39.69", priceCents: 4000 },
  { name: "72 shirt", costFen: 7200, domesticFen: 500, tier: "basic", acquisition: "18.865", rawPrice: "23.865", priceCents: 2500 },
  { name: "130 hoodie (20%)", costFen: 13000, domesticFen: 500, tier: "basic", acquisition: "33.075", rawPrice: "39.69", priceCents: 4000 },
  { name: "130 hoodie (25%)", costFen: 13000, domesticFen: 500, tier: "standard", acquisition: "33.075", rawPrice: "41.34375", priceCents: 4500 },
  { name: "260 shoes (10)", costFen: 26000, domesticFen: 1000, tier: "basic", acquisition: "66.15", rawPrice: "79.38", priceCents: 8000 },
  { name: "260 shoes (15)", costFen: 26000, domesticFen: 1500, tier: "basic", acquisition: "67.375", rawPrice: "80.85", priceCents: 8500 },
  { name: "460 shoes", costFen: 46000, domesticFen: 1500, tier: "basic", acquisition: "116.375", rawPrice: "139.65", priceCents: 14000 },
  { name: "150 sweatpants", costFen: 15000, domesticFen: 1000, tier: "basic", acquisition: "39.2", rawPrice: "47.04", priceCents: 5000 },
] as const;

/** D-12 boundaries: [0,15)->3 [15,40)->5 [40,80)->8 [80,inf)->12. */
export const MIN_PROFIT_BOUNDARIES = [
  { acquisition: "0", expectedCents: 300, tierFromCad: 0 },
  { acquisition: "14.99", expectedCents: 300, tierFromCad: 0 },
  { acquisition: "15", expectedCents: 500, tierFromCad: 15 },
  { acquisition: "39.99", expectedCents: 500, tierFromCad: 15 },
  { acquisition: "40", expectedCents: 800, tierFromCad: 40 },
  { acquisition: "79.99", expectedCents: 800, tierFromCad: 40 },
  { acquisition: "80", expectedCents: 1200, tierFromCad: 80 },
  { acquisition: "500", expectedCents: 1200, tierFromCad: 80 },
] as const;

/** PRICING_ENGINE §6 bands. Retail/price/logistics in cents. */
export const SAVINGS_BANDS = [
  { name: "exactly 30% is strong", retail: 10000, price: 6000, logistics: 1000, indicator: "strong", savings: 3000, rate: "0.3" },
  { name: "above 30% is strong", retail: 10000, price: 5500, logistics: 1000, indicator: "strong", savings: 3500, rate: "0.35" },
  { name: "just below 30% is moderate", retail: 10000, price: 6001, logistics: 1000, indicator: "moderate", savings: 2999, rate: "0.2999" },
  { name: "exactly 15% is moderate", retail: 10000, price: 7500, logistics: 1000, indicator: "moderate", savings: 1500, rate: "0.15" },
  { name: "just below 15% is weak", retail: 10000, price: 7501, logistics: 1000, indicator: "weak", savings: 1499, rate: "0.1499" },
  { name: "negative savings is weak", retail: 10000, price: 10000, logistics: 1000, indicator: "weak", savings: -1000, rate: "-0.1" },
] as const;

/** SHIPPING_ENGINE §3 (handoff §33). */
export const LOGISTICS_TABLE = [
  { name: "0.15 kg belt", weightG: 150, rawCad: "4.5", estimateCents: 1000, minimumApplied: true },
  { name: "0.365 kg T-shirt", weightG: 365, rawCad: "10.95", estimateCents: 1100, minimumApplied: false },
  { name: "0.83 kg hoodie", weightG: 830, rawCad: "24.9", estimateCents: 2500, minimumApplied: false },
  { name: "1.32 kg shoes", weightG: 1320, rawCad: "39.6", estimateCents: 4000, minimumApplied: false },
  { name: "2.0 kg", weightG: 2000, rawCad: "60", estimateCents: 6000, minimumApplied: false },
] as const;

/** 2.0 kg mixed order (shoes 1320 + T-shirt 365 + belt 150 + belt 165). */
export const MIXED_ORDER_LINES = [
  { unitWeightG: 1320, quantity: 1 },
  { unitWeightG: 365, quantity: 1 },
  { unitWeightG: 150, quantity: 1 },
  { unitWeightG: 165, quantity: 1 },
] as const;

export const VOLUMETRIC = [
  { name: "Haul 1 39x30x25", l: "39", w: "30", h: "25", volumetricG: 4875, kg: "4.875" },
  { name: "Haul 2 38x35x27", l: "38", w: "35", h: "27", volumetricG: 5985, kg: "5.985" },
] as const;

/** SHIPPING_ENGINE §7. Freight in fen, final weight in grams. */
export const HAULS = {
  haul1: {
    warehouseUnitsG: [375, 900, 185, 125, 800, 1435],
    warehouseTotalG: 3820,
    freightInitialFen: 21200,
    refundFen: 0,
    servicesFen: [1911, 1528, 1700],
    servicesTotalFen: 5139,
    totalFen: 26339,
  },
  haul2: {
    warehouseUnitsG: [605, 3960],
    warehouseTotalG: 4565,
    finalG: 4400,
    initialFen: 52800,
    refundFen: 7600,
    finalFen: 45200,
    fxToCad: "0.23983",
    perKgCnyApprox: "102.73",
    perKgCadCents: 2464,
  },
  haul3: {
    warehouseTotalG: 3227,
    finalG: 3145,
    initialFen: 41400,
    refundFen: 3800,
    finalFen: 37600,
    fxToCad: "0.23983",
    perKgCnyApprox: "119.55",
    perKgCadCents: 2867,
  },
  combined23: { finalG: 7545, finalFen: 82800, cadCents: 19858, perKgCadCents: 2632 },
} as const;

export const PRIORITY = { routeCostCents: 10000, min: "1.10", max: "1.15", minCharge: 11000, maxCharge: 11500 } as const;

/** Seeded deterministic PRNG (mulberry32) for property tests. Returns integers in [min, max]. */
export function makeRng(seed: number) {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { int: (min: number, max: number): number => min + Math.floor(next() * (max - min + 1)) };
}
