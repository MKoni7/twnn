import type { Settings } from "@/contracts/settings";
import { ActionForm } from "./action-form";
import { Section, TextAreaField, TextField } from "./fields";

/** Blank rows offered below existing rows of a repeating group (blank rows are ignored on save). */
const EXTRA_ROWS = 2;

type Action = Parameters<typeof ActionForm>[0]["action"];

const num = (name: string, label: string, value: number, hint?: string) => (
  <TextField key={name} label={label} name={name} inputMode="decimal" defaultValue={String(value)} hint={hint} required />
);

/** One field per SettingsSchema value. Saving creates a new version; it does not touch prices. */
export function SettingsForm({ settings, action }: { settings: Settings; action: Action }) {
  const tiers = settings.pricing.minProfitTiers;
  const weights = Object.entries(settings.shipping.defaultWeightsG);
  return (
    <ActionForm action={action} submitLabel="Save as new version" success="Saved as a new version. Review the repricing preview to apply it to prices." className="space-y-4">
      <Section title="FX (CNY and USD)" internal description="Internal. 1 CNY = X CAD for product pricing. USD shipping quotes: CAD = USD x market rate x bank multiplier.">
        <div className="grid gap-3 sm:grid-cols-3">
          {num("fx.internalCnyToCad", "Internal CNY to CAD", settings.fx.internalCnyToCad)}
          {num("fx.usdCadMarketRate", "USD to CAD market rate", settings.fx.usdCadMarketRate)}
          {num("fx.bankFxMultiplier", "Bank FX multiplier", settings.fx.bankFxMultiplier)}
        </div>
      </Section>

      <Section title="Pricing" internal description="Minimum profit by acquisition cost (lower bounds are inclusive), markup by value tier (fractions: 0.25 = 25%), rounding (always rounds up).">
        <div className="space-y-2">
          <p className="text-sm font-medium">Minimum profit tiers (CAD)</p>
          {Array.from({ length: tiers.length + EXTRA_ROWS }, (_, i) => (
            <div key={i} className="grid max-w-md grid-cols-2 gap-3">
              <TextField label={i === 0 ? "Acquisition from (CAD)" : ""} aria-label={`Tier ${i + 1} from`} name={`pricing.tier.${i}.fromCad`} inputMode="decimal" defaultValue={tiers[i]?.fromCad ?? ""} placeholder={i >= tiers.length ? "blank = unused" : undefined} />
              <TextField label={i === 0 ? "Minimum profit (CAD)" : ""} aria-label={`Tier ${i + 1} profit`} name={`pricing.tier.${i}.profitCad`} inputMode="decimal" defaultValue={tiers[i]?.profitCad ?? ""} />
            </div>
          ))}
          <p className="text-xs text-muted-foreground">The first tier must start at 0 and tiers must ascend.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          {(["basic", "standard", "strong_value", "premium_opportunity"] as const).map((k) => num(`pricing.markup.${k}`, `Markup: ${k.replace("_", " ")}`, settings.pricing.valueTierMarkups[k]))}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {num("pricing.rounding.thresholdCad", "Rounding threshold (CAD)", settings.pricing.rounding.thresholdCad)}
          {num("pricing.rounding.belowStepCad", "Round up below threshold to (CAD)", settings.pricing.rounding.belowStepCad)}
          {num("pricing.rounding.aboveStepCad", "Round up at/above threshold to (CAD)", settings.pricing.rounding.aboveStepCad)}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {num("pricing.savings.strong", "Savings: strong at", settings.pricing.savingsThresholds.strong)}
          {num("pricing.savings.moderate", "Savings: moderate at", settings.pricing.savingsThresholds.moderate)}
        </div>
      </Section>

      <Section title="Shipping" internal description="Standard air estimate: MAX(minimum, kg x rate), whole dollars. Priority is quoted manually within the multiplier range.">
        <div className="grid gap-3 sm:grid-cols-4">
          {num("shipping.standardRateCadPerKg", "Standard rate (CAD/kg)", settings.shipping.standardRateCadPerKg)}
          {num("shipping.standardMinimumCad", "Standard minimum (CAD)", settings.shipping.standardMinimumCad)}
          {num("shipping.estimatedFreightCostCadPerKg", "Est. freight cost (CAD/kg)", settings.shipping.estimatedFreightCostCadPerKg, "Internal; used for expected shipping profit.")}
          {num("shipping.volumetricDivisor", "Volumetric divisor", settings.shipping.volumetricDivisor)}
          {num("shipping.priorityMultiplierMin", "Priority multiplier min", settings.shipping.priorityMultiplierMin)}
          {num("shipping.priorityMultiplierDefault", "Priority multiplier default", settings.shipping.priorityMultiplierDefault)}
          {num("shipping.priorityMultiplierMax", "Priority multiplier max", settings.shipping.priorityMultiplierMax)}
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium">Reference default weights (grams)</p>
          {Array.from({ length: weights.length + EXTRA_ROWS }, (_, i) => (
            <div key={i} className="grid max-w-md grid-cols-2 gap-3">
              <TextField label="" aria-label={`Weight key ${i + 1}`} name={`shipping.weight.${i}.key`} defaultValue={weights[i]?.[0] ?? ""} placeholder={i >= weights.length ? "key" : undefined} />
              <TextField label="" aria-label={`Weight ${i + 1}`} name={`shipping.weight.${i}.value`} inputMode="numeric" defaultValue={weights[i]?.[1] ?? ""} placeholder={i >= weights.length ? "grams" : undefined} />
            </div>
          ))}
          <p className="text-xs text-muted-foreground">Category default weights are edited under Categories.</p>
        </div>
      </Section>

      <Section title="Storefront and quotes">
        <div className="grid gap-3 sm:grid-cols-3">
          {num("storefront.underPriceThresholdCad", "Under-price threshold (CAD)", settings.storefront.underPriceThresholdCad, "Excludes logistics. Drives the Under $50 page.")}
          {num("quotes.expiryDays", "Quote expiry (days)", settings.quotes.expiryDays)}
        </div>
      </Section>

      <Section title="Customer-facing copy" description="Shown to customers on tracking pages and the storefront. Review before launch.">
        <TextField label="Interac e-Transfer email" name="copy.etransferEmail" type="email" defaultValue={settings.customerCopy.etransferEmail} hint="Empty until you set it." />
        <TextAreaField label="Payment instructions" name="copy.paymentInstructions" defaultValue={settings.customerCopy.paymentInstructions} rows={4} required />
        <TextAreaField label="Pickup / delivery note" name="copy.pickupDeliveryNote" defaultValue={settings.customerCopy.pickupDeliveryNote} required />
        <TextAreaField label="Tax / duties note" name="copy.taxNote" defaultValue={settings.customerCopy.taxNote} required />
      </Section>

      <TextField label="What changed? (required, recorded in the version history)" name="note" required maxLength={500} />
    </ActionForm>
  );
}
