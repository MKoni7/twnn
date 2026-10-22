import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { CheckField, InternalBadge, SelectField, TextField } from "@/components/admin/fields";
import { SettingsNav } from "@/components/admin/settings-nav";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { type AdminCategory, listCategoriesAdmin } from "@/server/services/categories";
import { saveCategoryAction } from "../actions";

export const metadata: Metadata = { title: "Categories", robots: { index: false, follow: false } };

const BULK = [
  { value: "compact", label: "Compact" },
  { value: "normal", label: "Normal" },
  { value: "bulky", label: "Bulky" },
];

function CategoryForm({ category, parents }: { category?: AdminCategory; parents: { id: string; name: string }[] }) {
  return (
    <ActionForm action={saveCategoryAction} submitLabel={category ? "Save" : "Add category"} success="Category saved.">
      {category ? <input type="hidden" name="id" value={category.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-4">
        <TextField label="Name" name="name" defaultValue={category?.name ?? ""} required maxLength={80} />
        <TextField label="Slug" name="slug" defaultValue={category?.slug ?? ""} required pattern="[a-z0-9]+(-[a-z0-9]+)*" />
        <SelectField
          label="Parent"
          name="parentId"
          defaultValue={category?.parentId ?? ""}
          options={[{ value: "", label: "Top level" }, ...parents.filter((p) => p.id !== category?.id).map((p) => ({ value: p.id, label: p.name }))]}
        />
        <TextField label="Sort order" name="sortOrder" type="number" min={0} defaultValue={category?.sortOrder ?? 0} />
        <TextField label="Default weight (g) · Internal" name="defaultWeightG" type="number" min={1} defaultValue={category?.defaultWeightG ?? ""} hint="Blank = every product needs its own weight." />
        <SelectField label="Default bulk class · Internal" name="defaultBulkClass" defaultValue={category?.defaultBulkClass ?? "normal"} options={BULK} />
        <div className="flex items-end">
          <CheckField label="Active" name="active" defaultChecked={category?.active ?? true} />
        </div>
      </div>
    </ActionForm>
  );
}

async function Categories() {
  await requireAdminPage();
  const categories = await listCategoriesAdmin();
  const parents = categories.filter((c) => c.parentId === null);
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-semibold">Categories</h1>
        <InternalBadge />
      </div>
      <SettingsNav />
      <p className="text-sm text-muted-foreground">Two levels only. Changing a default weight reprices the standalone shipping estimate of products that rely on it.</p>
      <ul className="space-y-3">
        {categories.map((c) => (
          <li key={c.id} className={`rounded-xl border p-3 ${c.parentId ? "ml-6" : ""}`}>
            <p className="mb-2 text-sm text-muted-foreground">
              {c.parentName ? `${c.parentName} / ` : ""}
              <span className="font-medium text-foreground">{c.name}</span> · {c.productCount} products
            </p>
            <CategoryForm category={c} parents={parents} />
          </li>
        ))}
      </ul>
      <details className="rounded-xl border p-3">
        <summary className="cursor-pointer text-sm font-semibold">Add category</summary>
        <div className="mt-3">
          <CategoryForm parents={parents} />
        </div>
      </details>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <Categories />
    </Suspense>
  );
}
