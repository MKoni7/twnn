// Settings form <-> SettingsSchema mapping (pure, unit-tested). Field names are flat and stable so the
// form (src/components/admin/settings-form.tsx) and this parser stay in step.

import type { Settings } from "@/contracts/settings";

const text = (fd: FormData, name: string): string => {
  const v = fd.get(name);
  return typeof v === "string" ? v.trim() : "";
};
/** Empty -> undefined (Zod reports "required"); non-numeric text is passed through so Zod rejects it. */
const n = (fd: FormData, name: string): number | string | undefined => {
  const v = text(fd, name);
  if (v === "") return undefined;
  const num = Number(v);
  return Number.isFinite(num) ? num : v;
};

export function settingsFromForm(fd: FormData): unknown {
  const tiers: { fromCad: unknown; profitCad: unknown }[] = [];
  const weights: Record<string, unknown> = {};
  for (let i = 0; i < 50; i++) {
    if (fd.has(`pricing.tier.${i}.fromCad`)) {
      const fromCad = n(fd, `pricing.tier.${i}.fromCad`);
      const profitCad = n(fd, `pricing.tier.${i}.profitCad`);
      if (fromCad !== undefined || profitCad !== undefined) tiers.push({ fromCad, profitCad });
    }
    if (fd.has(`shipping.weight.${i}.key`)) {
      const key = text(fd, `shipping.weight.${i}.key`);
      const value = n(fd, `shipping.weight.${i}.value`);
      if (key !== "" || value !== undefined) weights[key] = value;
    }
  }
  return {
    fx: {
      internalCnyToCad: n(fd, "fx.internalCnyToCad"),
      usdCadMarketRate: n(fd, "fx.usdCadMarketRate"),
      bankFxMultiplier: n(fd, "fx.bankFxMultiplier"),
    },
    pricing: {
      minProfitTiers: tiers,
      valueTierMarkups: {
        basic: n(fd, "pricing.markup.basic"),
        standard: n(fd, "pricing.markup.standard"),
        strong_value: n(fd, "pricing.markup.strong_value"),
        premium_opportunity: n(fd, "pricing.markup.premium_opportunity"),
      },
      rounding: {
        mode: "ceil",
        thresholdCad: n(fd, "pricing.rounding.thresholdCad"),
        belowStepCad: n(fd, "pricing.rounding.belowStepCad"),
        aboveStepCad: n(fd, "pricing.rounding.aboveStepCad"),
      },
      savingsThresholds: { strong: n(fd, "pricing.savings.strong"), moderate: n(fd, "pricing.savings.moderate") },
    },
    shipping: {
      standardRateCadPerKg: n(fd, "shipping.standardRateCadPerKg"),
      standardMinimumCad: n(fd, "shipping.standardMinimumCad"),
      estimatedFreightCostCadPerKg: n(fd, "shipping.estimatedFreightCostCadPerKg"),
      priorityMultiplierMin: n(fd, "shipping.priorityMultiplierMin"),
      priorityMultiplierMax: n(fd, "shipping.priorityMultiplierMax"),
      priorityMultiplierDefault: n(fd, "shipping.priorityMultiplierDefault"),
      volumetricDivisor: n(fd, "shipping.volumetricDivisor"),
      defaultWeightsG: weights,
    },
    storefront: { underPriceThresholdCad: n(fd, "storefront.underPriceThresholdCad") },
    quotes: { expiryDays: n(fd, "quotes.expiryDays") },
    customerCopy: {
      etransferEmail: text(fd, "copy.etransferEmail"),
      paymentInstructions: text(fd, "copy.paymentInstructions"),
      pickupDeliveryNote: text(fd, "copy.pickupDeliveryNote"),
      taxNote: text(fd, "copy.taxNote"),
    },
  };
}

/** Inverse of settingsFromForm, used by tests to prove the mapping loses nothing. */
export function settingsToFormEntries(s: Settings): [string, string][] {
  const e: [string, string][] = [
    ["fx.internalCnyToCad", String(s.fx.internalCnyToCad)],
    ["fx.usdCadMarketRate", String(s.fx.usdCadMarketRate)],
    ["fx.bankFxMultiplier", String(s.fx.bankFxMultiplier)],
    ["pricing.rounding.thresholdCad", String(s.pricing.rounding.thresholdCad)],
    ["pricing.rounding.belowStepCad", String(s.pricing.rounding.belowStepCad)],
    ["pricing.rounding.aboveStepCad", String(s.pricing.rounding.aboveStepCad)],
    ["pricing.savings.strong", String(s.pricing.savingsThresholds.strong)],
    ["pricing.savings.moderate", String(s.pricing.savingsThresholds.moderate)],
    ["shipping.standardRateCadPerKg", String(s.shipping.standardRateCadPerKg)],
    ["shipping.standardMinimumCad", String(s.shipping.standardMinimumCad)],
    ["shipping.estimatedFreightCostCadPerKg", String(s.shipping.estimatedFreightCostCadPerKg)],
    ["shipping.priorityMultiplierMin", String(s.shipping.priorityMultiplierMin)],
    ["shipping.priorityMultiplierMax", String(s.shipping.priorityMultiplierMax)],
    ["shipping.priorityMultiplierDefault", String(s.shipping.priorityMultiplierDefault)],
    ["shipping.volumetricDivisor", String(s.shipping.volumetricDivisor)],
    ["storefront.underPriceThresholdCad", String(s.storefront.underPriceThresholdCad)],
    ["quotes.expiryDays", String(s.quotes.expiryDays)],
    ["copy.etransferEmail", s.customerCopy.etransferEmail],
    ["copy.paymentInstructions", s.customerCopy.paymentInstructions],
    ["copy.pickupDeliveryNote", s.customerCopy.pickupDeliveryNote],
    ["copy.taxNote", s.customerCopy.taxNote],
  ];
  for (const [k, v] of Object.entries(s.pricing.valueTierMarkups)) e.push([`pricing.markup.${k}`, String(v)]);
  s.pricing.minProfitTiers.forEach((t, i) => {
    e.push([`pricing.tier.${i}.fromCad`, String(t.fromCad)], [`pricing.tier.${i}.profitCad`, String(t.profitCad)]);
  });
  Object.entries(s.shipping.defaultWeightsG).forEach(([k, v], i) => {
    e.push([`shipping.weight.${i}.key`, k], [`shipping.weight.${i}.value`, String(v)]);
  });
  return e;
}
