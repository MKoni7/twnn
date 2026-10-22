import { ActionForm } from "./action-form";
import { SelectField, TextAreaField, TextField } from "./fields";
import { PLATFORMS } from "./source-form";

type Action = Parameters<typeof ActionForm>[0]["action"];

export type SupplierFormValues = {
  id?: string;
  name: string;
  platform: string;
  contact: string;
  url: string;
  specialization: string;
  reliability: number | null;
  processingSpeedDays: number | null;
  domesticShippingNotes: string;
  qualityNotes: string;
  notes: string;
};

export const EMPTY_SUPPLIER: SupplierFormValues = {
  name: "",
  platform: "taobao",
  contact: "",
  url: "",
  specialization: "",
  reliability: null,
  processingSpeedDays: null,
  domesticShippingNotes: "",
  qualityNotes: "",
  notes: "",
};

export function SupplierForm({ values, action }: { values: SupplierFormValues; action: Action }) {
  return (
    <ActionForm action={action} submitLabel={values.id ? "Save supplier" : "Create supplier"} success="Supplier saved.">
      {values.id ? <input type="hidden" name="id" value={values.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField label="Name" name="name" defaultValue={values.name} required maxLength={120} />
        <SelectField label="Platform" name="platform" defaultValue={values.platform} options={PLATFORMS} />
        <TextField label="Specialization" name="specialization" defaultValue={values.specialization} maxLength={200} />
        <TextField label="Contact" name="contact" defaultValue={values.contact} maxLength={200} />
        <TextField label="Shop URL" name="url" type="url" defaultValue={values.url} placeholder="https://" />
        <TextField label="Reliability (1-5)" name="reliability" type="number" min={1} max={5} defaultValue={values.reliability ?? ""} />
        <TextField label="Processing speed (days)" name="processingSpeedDays" type="number" min={0} max={365} defaultValue={values.processingSpeedDays ?? ""} />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <TextAreaField label="Domestic shipping patterns" name="domesticShippingNotes" defaultValue={values.domesticShippingNotes} />
        <TextAreaField label="Quality notes" name="qualityNotes" defaultValue={values.qualityNotes} />
        <TextAreaField label="Notes" name="notes" defaultValue={values.notes} />
      </div>
    </ActionForm>
  );
}
