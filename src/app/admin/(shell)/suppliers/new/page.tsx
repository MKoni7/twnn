import type { Metadata } from "next";
import { Suspense } from "react";
import { InternalBadge } from "@/components/admin/fields";
import { EMPTY_SUPPLIER, SupplierForm } from "@/components/admin/supplier-form";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { saveSupplierAction } from "../actions";

export const metadata: Metadata = { title: "New supplier", robots: { index: false, follow: false } };

async function NewSupplier() {
  await requireAdminPage();
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-semibold">New supplier</h1>
        <InternalBadge />
      </div>
      <SupplierForm values={EMPTY_SUPPLIER} action={saveSupplierAction} />
    </div>
  );
}

export default function NewSupplierPage() {
  return (
    <Suspense fallback={null}>
      <NewSupplier />
    </Suspense>
  );
}
