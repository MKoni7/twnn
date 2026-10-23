import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { InternalBadge, Section, SelectField, StatusChip, TextAreaField, TextField } from "@/components/admin/fields";
import { cad, dateTime } from "@/components/admin/format";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { BATCH_CADENCE_DAYS, cadenceNote, listBatches, listUnbatchedItems } from "@/server/services/batches-admin";
import { addItemsAction, createBatchAction } from "./actions";

export const metadata: Metadata = { title: "Purchasing Batches", robots: { index: false, follow: false } };

const CADENCE_TEXT = {
  early: "early (under 7 days)",
  on_cadence: "within the 7 to 14 day rhythm",
  overdue: "older than 14 days",
} as const;

async function Batches() {
  await requireAdminPage();
  const [batches, unbatched] = await Promise.all([listBatches(), listUnbatchedItems()]);
  const openBatches = batches.filter((b) => b.status === "open");
  const oldestPaid = unbatched.reduce<Date | null>((min, r) => (r.paidAt && (!min || r.paidAt < min) ? r.paidAt : min), null);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Purchasing Batches</h1>
        <InternalBadge />
      </div>
      <p className="text-sm text-muted-foreground">
        Batches group paid order items for buying from suppliers, typically every {BATCH_CADENCE_DAYS.min} to {BATCH_CADENCE_DAYS.max} days. They are separate from international hauls.
      </p>

      <Section title="Paid items not yet in a batch" internal description={unbatched.length === 0 ? "Nothing is waiting." : oldestPaid ? `${unbatched.length} line(s) waiting. Oldest payment ${dateTime(oldestPaid)}.` : undefined}>
        {unbatched.length > 0 ? (
          openBatches.length === 0 ? (
            <p className="text-sm">Create an open batch below, then add these items to it.</p>
          ) : (
            <ActionForm action={addItemsAction} submitLabel="Add selected items to batch" success="Items added to the batch.">
              <SelectField label="Batch" name="batchId" options={openBatches.map((b) => ({ value: b.id, label: `${b.code} (opened ${dateTime(b.openedAt)})` }))} />
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Add</TableHead>
                      <TableHead>Order</TableHead>
                      <TableHead>Item</TableHead>
                      <TableHead>Supplier</TableHead>
                      <TableHead>Paid</TableHead>
                      <TableHead>Unbatched</TableHead>
                      <TableHead>Quantity to add</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {unbatched.map((r, idx) => (
                      <TableRow key={r.orderItemId}>
                        <TableCell>
                          <input type="hidden" name={`item.${idx}.id`} value={r.orderItemId} />
                          <input type="checkbox" name={`item.${idx}.take`} aria-label={`Add ${r.productName} from order ${r.orderNumber}`} className="size-4" />
                        </TableCell>
                        <TableCell>
                          <Link href={`/admin/orders/${r.orderNumber}`} className="underline underline-offset-4">
                            #{r.orderNumber}
                          </Link>
                        </TableCell>
                        <TableCell>
                          <div className="font-medium">{r.productName}</div>
                          <div className="text-xs text-muted-foreground">{[r.tierDisplayName, r.size, r.colour].filter(Boolean).join(" · ")}</div>
                        </TableCell>
                        <TableCell>{r.supplierName ?? "-"}</TableCell>
                        <TableCell className="text-xs">{dateTime(r.paidAt)}</TableCell>
                        <TableCell>
                          {r.unbatched} of {r.quantity}
                        </TableCell>
                        <TableCell>
                          <input name={`item.${idx}.qty`} type="number" min={1} max={r.unbatched} defaultValue={r.unbatched} aria-label={`Quantity of ${r.productName} to add`} className="w-20 rounded-lg border bg-background px-2 py-1 text-sm" />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <p className="text-xs text-muted-foreground">Lines are grouped into supplier orders by each item&apos;s primary supplier. You can regroup them on the batch page.</p>
            </ActionForm>
          )
        ) : null}
      </Section>

      <Section title="New batch" internal>
        <ActionForm action={createBatchAction} submitLabel="Create batch" success="Batch created." className="grid gap-3 sm:grid-cols-3 sm:items-end">
          <TextField label="Code (optional)" name="code" maxLength={40} hint="Leave empty for PB-YYYY-MM-A." />
          <TextAreaField label="Notes" name="notes" maxLength={2000} className="sm:col-span-2" />
        </ActionForm>
      </Section>

      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Batch</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Opened</TableHead>
              <TableHead>Age</TableHead>
              <TableHead>Supplier orders</TableHead>
              <TableHead>Lines</TableHead>
              <TableHead>Expected acquisition</TableHead>
              <TableHead>Actual CNY to CAD</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {batches.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                  No batches yet.
                </TableCell>
              </TableRow>
            ) : null}
            {batches.map((b) => {
              const note = cadenceNote(b.status, b.ageDays);
              return (
                <TableRow key={b.id}>
                  <TableCell>
                    <Link href={`/admin/batches/${b.id}`} className="font-medium underline-offset-4 hover:underline">
                      {b.code}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <StatusChip value={b.status} />
                  </TableCell>
                  <TableCell className="text-xs">{dateTime(b.openedAt)}</TableCell>
                  <TableCell className={note === "overdue" ? "text-red-700 dark:text-red-400" : ""}>
                    {b.ageDays} d{note ? <span className="block text-xs text-muted-foreground">{CADENCE_TEXT[note]}</span> : null}
                  </TableCell>
                  <TableCell>{b.supplierOrderCount}</TableCell>
                  <TableCell>{b.itemCount}</TableCell>
                  <TableCell>{cad(b.expectedAcquisitionCents)}</TableCell>
                  <TableCell>{b.actualCnyToCadRate ?? "not entered"}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

export default function BatchesPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <Batches />
    </Suspense>
  );
}
