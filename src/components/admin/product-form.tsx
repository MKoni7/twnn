import { ActionForm } from "./action-form";
import { CheckField, Section, SelectField, TextAreaField, TextField } from "./fields";

type Action = Parameters<typeof ActionForm>[0]["action"];

export type ProductFormValues = {
  id?: string;
  name: string;
  slug: string;
  description: string;
  categoryId: string;
  audience: string;
  brand: string;
  isVerifiedQuality: boolean;
  estimatedWeightG: number | null;
  actualWarehouseWeightG: number | null;
  bulkClass: string;
  shippingClass: string;
  boxRemoval: boolean;
  notes: string;
};

export const EMPTY_PRODUCT: ProductFormValues = {
  name: "",
  slug: "",
  description: "",
  categoryId: "",
  audience: "unisex",
  brand: "",
  isVerifiedQuality: false,
  estimatedWeightG: null,
  actualWarehouseWeightG: null,
  bulkClass: "normal",
  shippingClass: "standard",
  boxRemoval: false,
  notes: "",
};

/** Public + Internal product fields in one form (ProductInput). */
export function ProductForm({
  values,
  categories,
  action,
}: {
  values: ProductFormValues;
  categories: { id: string; name: string; parentId: string | null }[];
  action: Action;
}) {
  return (
    <ActionForm action={action} submitLabel={values.id ? "Save product" : "Create product"} success="Product saved." className="space-y-4">
      {values.id ? <input type="hidden" name="id" value={values.id} /> : null}
      <Section title="Public" description="Shown to customers on the storefront.">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Name" name="name" defaultValue={values.name} required maxLength={160} />
          <TextField label="Slug (URL)" name="slug" defaultValue={values.slug} required pattern="[a-z0-9]+(-[a-z0-9]+)*" hint="lowercase-with-dashes. Changing it changes the product URL." />
          <SelectField
            label="Category"
            name="categoryId"
            defaultValue={values.categoryId}
            required
            options={[
              { value: "", label: "Choose…" },
              ...categories.map((c) => ({ value: c.id, label: `${c.parentId ? "- " : ""}${c.name}` })),
            ]}
          />
          <SelectField
            label="Audience"
            name="audience"
            defaultValue={values.audience}
            options={[
              { value: "unisex", label: "Unisex" },
              { value: "men", label: "Men" },
              { value: "women", label: "Women" },
            ]}
          />
          <TextField label="Brand" name="brand" defaultValue={values.brand} maxLength={80} hint="Leave empty for unbranded goods. A brand needs the legitimate-goods attestation before the product can go live; changing the brand resets it." />
          <div className="flex items-end">
            <CheckField label="Quality verified" name="isVerifiedQuality" defaultChecked={values.isVerifiedQuality} hint="Shows the badge: this exact product or source was ordered and inspected." />
          </div>
        </div>
        <TextAreaField label="Description (plain text)" name="description" defaultValue={values.description} rows={5} maxLength={5000} />
      </Section>

      <Section title="Internal" internal description="Never shown to customers.">
        <div className="grid gap-3 sm:grid-cols-4">
          <TextField label="Estimated weight (g)" name="estimatedWeightG" type="number" min={1} max={50000} defaultValue={values.estimatedWeightG ?? ""} hint="Blank uses the category default." />
          <TextField label="Latest actual weight (g)" value={values.actualWarehouseWeightG ?? ""} readOnly disabled placeholder="not yet received" hint="From the warehouse; read-only." />
          <SelectField label="Bulk class" name="bulkClass" defaultValue={values.bulkClass} options={[{ value: "compact", label: "Compact" }, { value: "normal", label: "Normal" }, { value: "bulky", label: "Bulky" }]} />
          <SelectField label="Shipping class" name="shippingClass" defaultValue={values.shippingClass} options={[{ value: "standard", label: "Standard" }, { value: "priority_only", label: "Priority only" }]} />
        </div>
        <CheckField label="Box removal" name="boxRemoval" defaultChecked={values.boxRemoval} hint="Remove the retail box at the warehouse." />
        <TextAreaField label="Notes" name="notes" defaultValue={values.notes} maxLength={2000} />
      </Section>
    </ActionForm>
  );
}
