import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { InternalBadge, StatusChip } from "@/components/admin/fields";
import { SupplierForm } from "@/components/admin/supplier-form";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { getSupplier } from "@/server/services/suppliers";
import { archiveSupplierAction, saveSupplierAction } from "../actions";

export const metadata: Metadata = { title: "Supplier", robots: { index: false, follow: false } };

async function SupplierDetail({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await getSupplier(id);
  if (!data) notFound();
  const { supplier: s, linked } = data;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/admin/suppliers" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          Suppliers
        </Link>
        <h1 className="text-2xl font-semibold">{s.name}</h1>
        <InternalBadge />
        <StatusChip value={s.archivedAt ? "archived" : "active"} />
      </div>
      <SupplierForm
        action={saveSupplierAction}
        values={{
          id: s.id,
          name: s.name,
          platform: s.platform,
          contact: s.contact ?? "",
          url: s.url ?? "",
          specialization: s.specialization ?? "",
          reliability: s.reliability,
          processingSpeedDays: s.processingSpeedDays,
          domesticShippingNotes: s.domesticShippingNotes ?? "",
          qualityNotes: s.qualityNotes ?? "",
          notes: s.notes ?? "",
        }}
      />
      <ActionForm action={archiveSupplierAction} submitLabel={s.archivedAt ? "Restore supplier" : "Archive supplier"} variant="outline" success="Updated.">
        <input type="hidden" name="id" value={s.id} />
        <input type="hidden" name="archived" value={s.archivedAt ? "false" : "true"} />
        <p className="text-sm text-muted-foreground">Suppliers are archived, never deleted, so cost history on products stays intact.</p>
      </ActionForm>
      <section className="space-y-2">
        <h2 className="text-base font-semibold">Linked products ({linked.filter((l) => l.active).length} active)</h2>
        {linked.length === 0 ? <p className="text-sm text-muted-foreground">No products use this supplier yet.</p> : null}
        <ul className="divide-y rounded-xl border text-sm">
          {linked.map((l, i) => (
            <li key={`${l.productId}-${i}`} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <Link href={`/admin/products/${l.productId}`} className="font-medium underline-offset-4 hover:underline">
                {l.productName}
              </Link>
              <span className="text-muted-foreground">
                {l.tierName} · {l.role}
              </span>
              {l.active ? null : <StatusChip value="inactive" label="Inactive source" />}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default function SupplierPage({ params }: PageProps<"/admin/suppliers/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <SupplierDetail params={params} />
    </Suspense>
  );
}
