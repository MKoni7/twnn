import { ActionForm } from "./action-form";
import { CheckField, SelectField, TextField } from "./fields";
import { amountText } from "./format";

type Action = Parameters<typeof ActionForm>[0]["action"];

export type SourceFormValues = {
  id?: string;
  supplierId: string;
  role: string;
  platform: string;
  sourceUrl: string;
  costFen: number | null;
  estimatedDomesticFen: number | null;
  notes: string;
  active: boolean;
};

export const PLATFORMS = ["yupoo", "taobao", "weidian", "1688", "direct", "other"].map((p) => ({ value: p, label: p }));

/** One supplier source for a tier. Costs are CNY; the pricing engine reads the active primary. */
export function SourceForm({
  tierId,
  productId,
  suppliers,
  values,
  save,
  deactivate,
}: {
  tierId: string;
  productId: string;
  suppliers: { id: string; name: string }[];
  values?: SourceFormValues;
  save: Action;
  deactivate?: Action;
}) {
  const v = values;
  return (
    <div className="rounded-lg border bg-background p-3">
      <ActionForm action={save} submitLabel={v?.id ? "Save source" : "Add source"} success="Source saved and tier repriced.">
        {v?.id ? <input type="hidden" name="id" value={v.id} /> : null}
        <input type="hidden" name="tierId" value={tierId} />
        <input type="hidden" name="productId" value={productId} />
        <div className="grid gap-3 sm:grid-cols-4">
          <SelectField label="Supplier" name="supplierId" defaultValue={v?.supplierId ?? ""} required options={[{ value: "", label: "Choose…" }, ...suppliers.map((s) => ({ value: s.id, label: s.name }))]} />
          <SelectField label="Role" name="role" defaultValue={v?.role ?? "primary"} options={[{ value: "primary", label: "Primary (priced from)" }, { value: "backup", label: "Backup" }]} />
          <SelectField label="Platform" name="platform" defaultValue={v?.platform ?? "taobao"} options={PLATFORMS} />
          <TextField label="Source URL" name="sourceUrl" type="url" defaultValue={v?.sourceUrl ?? ""} placeholder="https://" />
          <TextField label="Cost (CNY)" name="costCny" inputMode="decimal" required defaultValue={amountText(v?.costFen)} />
          <TextField label="Domestic shipping est. (CNY)" name="estimatedDomesticCny" inputMode="decimal" defaultValue={amountText(v?.estimatedDomesticFen ?? 0)} />
          <TextField label="Notes" name="notes" defaultValue={v?.notes ?? ""} className="sm:col-span-1" />
          <div className="flex items-end">
            <CheckField label="Active" name="active" defaultChecked={v?.active ?? true} />
          </div>
        </div>
      </ActionForm>
      {v?.id && v.active && deactivate ? (
        <ActionForm action={deactivate} submitLabel="Deactivate source" variant="outline" success="Source deactivated." className="mt-2">
          <input type="hidden" name="id" value={v.id} />
          <input type="hidden" name="productId" value={productId} />
        </ActionForm>
      ) : null}
    </div>
  );
}
