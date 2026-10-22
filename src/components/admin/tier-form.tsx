"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/contracts/results";
import type { EnginePanel } from "@/server/services/products";
import { CheckField, SelectField, TextAreaField, TextField } from "./fields";
import { ResultMessage } from "./action-form";
import { cad } from "./format";

type Action = (prev: ActionResult<unknown> | null, fd: FormData) => Promise<ActionResult<unknown>>;
type Preview = (input: unknown) => Promise<ActionResult<EnginePanel>>;

export type TierFormValues = {
  id?: string;
  productId: string;
  code: string;
  displayName: string;
  description: string;
  isCustomerFacing: boolean;
  sortOrder: number;
  active: boolean;
  valueTier: string;
  comparableRetail: string;
  manualOverridePrice: string;
  overrideReason: string;
  /** Saved primary source cost (CNY text); the panel previews with these. */
  primaryCostCny: string | null;
  primaryDomesticCny: string | null;
  categoryId: string;
  estimatedWeightG: number | null;
};

const VALUE_TIERS = [
  { value: "basic", label: "Basic" },
  { value: "standard", label: "Standard" },
  { value: "strong_value", label: "Strong value" },
  { value: "premium_opportunity", label: "Premium opportunity" },
];

const SAVINGS_LABEL: Record<string, string> = { strong: "Strong", moderate: "Moderate", weak: "Weak", unknown: "Unknown (no comparable retail)" };

const rate = (r: string | null) => (r === null ? "-" : `${(Number(r) * 100).toFixed(1)}%`);

/** Quality-tier editor (Public + Internal fields) with the live engine panel computed server-side. */
export function TierForm({ values, save, preview }: { values: TierFormValues; save: Action; preview: Preview }) {
  const [result, formAction, pending] = useActionState(save, null);
  const [valueTier, setValueTier] = useState(values.valueTier);
  const [override, setOverride] = useState(values.manualOverridePrice);
  const [comparable, setComparable] = useState(values.comparableRetail);
  const [panel, setPanel] = useState<EnginePanel | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  const seq = useRef(0);
  const canPreview = values.primaryCostCny !== null && /^\d{1,7}(\.\d{1,2})?$/.test(override || "0") && /^\d{1,7}(\.\d{1,2})?$/.test(comparable || "0");

  useEffect(() => {
    if (!canPreview) return;
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      const res = await preview({
        costCny: values.primaryCostCny,
        domesticCny: values.primaryDomesticCny ?? "0",
        valueTier,
        manualOverridePrice: override.trim() || null,
        comparableRetail: comparable.trim() || null,
        productId: values.productId,
        categoryId: values.categoryId,
        estimatedWeightG: values.estimatedWeightG,
      });
      if (mine !== seq.current) return;
      if (res.ok) {
        setPanel(res.data);
        setPanelError(null);
      } else {
        setPanelError(res.error.message);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [canPreview, preview, values.primaryCostCny, values.primaryDomesticCny, values.productId, values.categoryId, values.estimatedWeightG, valueTier, override, comparable]);

  return (
    <form action={formAction} className="space-y-4">
      {values.id ? <input type="hidden" name="id" value={values.id} /> : null}
      <input type="hidden" name="productId" value={values.productId} />
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField label="Display name" name="displayName" defaultValue={values.displayName} required maxLength={80} />
        <TextField label="Code" name="code" defaultValue={values.code} required pattern="[a-z0-9_]{1,40}" hint="a-z, 0-9, _ (unique per product)" />
        <TextField label="Sort order" name="sortOrder" type="number" min={0} defaultValue={values.sortOrder} />
      </div>
      <TextAreaField label="Description (public)" name="description" defaultValue={values.description} hint="What is materially different about this tier. Shown to customers." maxLength={1000} />
      <div className="flex flex-wrap gap-6">
        <CheckField label="Customer-facing" name="isCustomerFacing" defaultChecked={values.isCustomerFacing} hint="Off = hidden default tier (no selector shown)." />
        <CheckField label="Active" name="active" defaultChecked={values.active} />
      </div>

      <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">Internal pricing</p>
        <div className="grid gap-3 sm:grid-cols-4">
          <SelectField label="Value tier" name="valueTier" value={valueTier} onChange={(e) => setValueTier(e.target.value)} options={VALUE_TIERS} />
          <TextField label="Comparable retail (CAD)" name="comparableRetail" inputMode="decimal" value={comparable} onChange={(e) => setComparable(e.target.value)} placeholder="optional" />
          <TextField label="Manual override price (CAD)" name="manualOverridePrice" inputMode="decimal" value={override} onChange={(e) => setOverride(e.target.value)} placeholder="none" />
          <TextField label="Override reason" name="overrideReason" defaultValue={values.overrideReason} maxLength={500} />
        </div>

        <div className="mt-3 rounded-md border bg-background p-3 text-sm" aria-live="polite">
          <p className="mb-2 text-xs font-semibold">Live engine panel{panel ? ` (settings v${panel.settingsVersionId}, 1 CNY = ${panel.fxRate} CAD)` : ""}</p>
          {values.primaryCostCny === null ? (
            <p className="text-muted-foreground">Add a primary supplier source below to price this tier.</p>
          ) : panelError ? (
            <p className="text-destructive">{panelError}</p>
          ) : !panel ? (
            <p className="text-muted-foreground">Calculating…</p>
          ) : (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-3">
              <Row k="Acquisition cost" v={`${cad(panel.acquisitionCents)} (${panel.acquisitionCad})`} />
              <Row k="Minimum profit" v={cad(panel.minimumProfitCents)} />
              <Row k="Markup" v={rate(panel.markupRate)} />
              <Row k="Raw price" v={`CAD ${Number(panel.rawPriceCad).toFixed(4)}`} />
              <Row k="Recommended price" v={cad(panel.recommendedPriceCents)} />
              <Row k="Effective price" v={`${cad(panel.effectivePriceCents)}${panel.overridden ? " (override)" : ""}`} strong />
              <Row k="Expected margin" v={cad(panel.marginCents)} />
              <Row k="Standalone logistics" v={panel.standaloneLogisticsCents === null ? "Weight missing" : `${cad(panel.standaloneLogisticsCents)}${panel.bestValueCombined ? " (best value combined)" : ""}`} />
              <Row
                k="Savings vs retail"
                v={panel.savings ? `${SAVINGS_LABEL[panel.savings.indicator]}${panel.savings.savingsRate !== null ? `, ${rate(panel.savings.savingsRate)}` : ""}` : "n/a"}
              />
            </dl>
          )}
          {panel && panel.warnings.length ? (
            <ul className="mt-2 list-disc pl-5 text-amber-700 dark:text-amber-400">
              {panel.warnings.map((w) => (
                <li key={w}>{w === "BELOW_COST" ? "Override is below acquisition cost." : "Override is below the minimum acceptable profit."}</li>
              ))}
            </ul>
          ) : null}
          <p className="mt-2 text-xs text-muted-foreground">Computed on the server from the saved primary source; save to apply.</p>
        </div>
      </div>

      <ResultMessage result={result} success="Tier saved and repriced." />
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? "Saving…" : values.id ? "Save tier" : "Add tier"}
      </Button>
    </form>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{k}</dt>
      <dd className={strong ? "font-semibold" : undefined}>{v}</dd>
    </div>
  );
}
