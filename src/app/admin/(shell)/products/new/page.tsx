import type { Metadata } from "next";
import { Suspense } from "react";
import { EMPTY_PRODUCT, ProductForm } from "@/components/admin/product-form";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { listCategoriesAdmin } from "@/server/services/categories";
import { saveProductAction } from "../actions";

export const metadata: Metadata = { title: "New product", robots: { index: false, follow: false } };

async function NewProduct() {
  await requireAdminPage();
  const categories = (await listCategoriesAdmin()).filter((c) => c.active);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">New product</h1>
      <p className="text-sm text-muted-foreground">Created as a draft with a hidden default tier. Add images, variants and a supplier source next, then publish.</p>
      <ProductForm values={EMPTY_PRODUCT} categories={categories} action={saveProductAction} />
    </div>
  );
}

export default function NewProductPage() {
  return (
    <Suspense fallback={null}>
      <NewProduct />
    </Suspense>
  );
}
