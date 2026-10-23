import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { InternalBadge, SelectField, Section, StatusChip, TextAreaField, TextField } from "@/components/admin/fields";
import { amountText, cad, cny, dateTime } from "@/components/admin/format";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { BatchStatus } from "@/contracts/enums";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { cadenceNote, getBatch } from "@/server/services/batches-admin";
import { moveBatchItemAction, removeBatchItemAction, transitionBatchAction, updateBatchAction, updateSupplierOrderAction } from "../actions";

export const metadata: Metadata = { title: "Purchasing batch", robots: { index: false, follow: false } };

const SO_STATUS = [
  { value: "pending", label: "Pending (not ordered)" },
  { value: "ordered", label: "Ordered with the supplier" },
  { value: "shipped_domestic", label: "Shipped within China" },
  { value: "received", label: "Received" },
];
const NEXT: Record<BatchStatus, { to: BatchStatus; label: string }[]> = {
  open: [{ to: "purchasing", label: "Start purchasing" }],
  purchasing: [
    { to: "purchased", label: "Mark purchased" },
    { to: "open", label: "Back to open" },
  ],
  purchased: [{ to: "closed", label: "Close batch" }],
  closed: [],
};

async function BatchDetail({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const data = await getBatch(id);
  if (!data) notFound();
  const { batch } = data;
  const status = batch.status as BatchStatus;
  const note = cadenceNote(status, data.ageDays);
  const hid = <input type="hidden" name="batchId" value={batch.id} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/admin/batches" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          Purchasing Batches
        </Link>
        <h1 className="text-2xl font-semibold">{batch.code}</h1>
        <StatusChip value={status} />
        <InternalBadge />
        <span className="text-sm text-muted-foreground">
          Opened {dateTime(batch.openedAt)} · {data.ageDays} d old{note === "overdue" ? " (older than the 14 day rhythm)" : ""}
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Batch" internal>
          <div className="flex flex-wrap gap-2">
            {NEXT[status].map((n) => (
              <ActionForm key={n.to} action={transitionBatchAction} submitLabel={n.label} variant={n.to === "open" ? "outline" : "default"} success="Batch updated." className="flex items-center gap-2">
                <input type="hidden" name="id" value={batch.id} />
                <input type="hidden" name="to" value={n.to} />
              </ActionForm>
            ))}
            {NEXT[status].length === 0 ? <p className="text-sm text-muted-foreground">This batch is closed.</p> : null}
          </div>
          <ActionForm action={updateBatchAction} submitLabel="Save batch" success="Batch saved.">
            <input type="hidden" name="id" value={batch.id} />
            <TextField
              label="Actual CNY to CAD rate"
              name="actualCnyToCadRate"
              inputMode="decimal"
              defaultValue={batch.actualCnyToCadRate ?? ""}
              hint="Enter when the funds were converted, e.g. 0.23983. Actual profit uses this, never the pricing rate."
            />
            <TextAreaField label="Notes" name="notes" defaultValue={batch.notes ?? ""} maxLength={2000} />
          </ActionForm>
        </Section>

        <Section title="Expected vs actual acquisition" internal description="Expected is the order snapshot (pricing rate). Actual uses recorded unit costs, allocated domestic freight and the batch rate.">
          <dl className="space-y-1 text-sm">
            <div className="flex justify-between">
              <dt>Expected acquisition</dt>
              <dd>{cad(data.expectedTotalCents)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Actual acquisition</dt>
              <dd>{data.actualTotalCents === null ? "incomplete" : cad(data.actualTotalCents)}</dd>
            </div>
            {data.actualTotalCents !== null ? (
              <div className="flex justify-between font-medium">
                <dt>Difference (actual minus expected)</dt>
                <dd>{cad(data.actualTotalCents - data.expectedTotalCents)}</dd>
              </div>
            ) : (
              <div className="flex justify-between text-muted-foreground">
                <dt>Recorded so far</dt>
                <dd>{cad(data.actualPartialCents)}</dd>
              </div>
            )}
          </dl>
          {!data.complete ? <p className="text-xs text-muted-foreground">Actual is incomplete until every line has a unit cost, an allocated domestic freight and the batch rate. Missing values are never estimated.</p> : null}
        </Section>
      </div>

      {data.supplierOrders.length === 0 ? <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">No items yet. Add paid items from the Purchasing Batches page.</p> : null}

      {data.supplierOrders.map(({ so, supplierName, lines }) => {
        const goodsFromLines = lines.reduce((s, l) => s + (l.line.actualUnitCostFen ?? 0) * l.line.quantity, 0);
        const lineCostsKnown = lines.length > 0 && lines.every((l) => l.line.actualUnitCostFen !== null);
        return (
          <Section key={so.id} title={`${supplierName}`} internal description={`Supplier order · ${so.status.replace(/_/g, " ")}${so.orderedAt ? ` · ordered ${dateTime(so.orderedAt)}` : ""}`}>
            <ActionForm action={updateSupplierOrderAction} submitLabel="Save supplier order" success="Supplier order saved.">
              <input type="hidden" name="id" value={so.id} />
              {hid}
              <div className="grid gap-3 sm:grid-cols-4">
                <TextField label="Platform order ref" name="platformOrderRef" defaultValue={so.platformOrderRef ?? ""} maxLength={120} />
                <TextField label="Actual goods cost (CNY)" name="actualGoodsCny" inputMode="decimal" defaultValue={amountText(so.actualGoodsFen)} />
                <TextField label="Actual domestic freight (CNY)" name="actualDomesticFreightCny" inputMode="decimal" defaultValue={amountText(so.actualDomesticFreightFen)} />
                <SelectField
                  label="Domestic freight allocation"
                  name="allocationMethod"
                  defaultValue={so.domesticAllocationMethod}
                  options={[
                    { value: "proportional", label: "Proportional to cost" },
                    { value: "equal", label: "Equal per unit" },
                  ]}
                />
              </div>
              <SelectField label="Status" name="status" defaultValue={so.status} options={SO_STATUS} hint="Ordering moves the items to Purchased and creates one warehouse unit per piece. The batch must be in purchasing." className="max-w-sm" />
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Order</TableHead>
                      <TableHead>Item</TableHead>
                      <TableHead>Qty</TableHead>
                      <TableHead>Expected unit cost</TableHead>
                      <TableHead>Actual unit cost (CNY)</TableHead>
                      <TableHead>Allocated domestic</TableHead>
                      <TableHead>Expected</TableHead>
                      <TableHead>Actual</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {lines.map((l, idx) => (
                      <TableRow key={l.line.id}>
                        <TableCell>
                          <Link href={`/admin/orders/${l.orderNumber}`} className="underline underline-offset-4">
                            #{l.orderNumber}
                          </Link>
                        </TableCell>
                        <TableCell>
                          <div className="font-medium">{l.productName}</div>
                          <div className="text-xs text-muted-foreground">{[l.tierDisplayName, l.size, l.colour].filter(Boolean).join(" · ")}</div>
                          <div className="text-xs text-muted-foreground">{l.line.status.replace(/_/g, " ")}</div>
                        </TableCell>
                        <TableCell>
                          {l.line.quantity}
                          {l.line.quantity !== l.itemQuantity ? <span className="block text-xs text-muted-foreground">of {l.itemQuantity}</span> : null}
                        </TableCell>
                        <TableCell className="text-xs">
                          {cny(l.estUnitCostFen)}
                          <div className="text-muted-foreground">+ {cny(l.estUnitDomesticFen)} domestic</div>
                        </TableCell>
                        <TableCell>
                          <input type="hidden" name={`line.${idx}.id`} value={l.line.id} />
                          <input name={`line.${idx}.cost`} inputMode="decimal" defaultValue={amountText(l.line.actualUnitCostFen)} aria-label={`Actual unit cost for ${l.productName}, order ${l.orderNumber}`} className="w-24 rounded-lg border bg-background px-2 py-1 text-sm" />
                        </TableCell>
                        <TableCell>{l.line.allocatedDomesticFen === null ? <span className="text-muted-foreground">pending</span> : cny(l.line.allocatedDomesticFen)}</TableCell>
                        <TableCell>{cad(l.expectedCents)}</TableCell>
                        <TableCell>{l.actualCents === null ? <span className="text-muted-foreground">incomplete</span> : cad(l.actualCents)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {lineCostsKnown && so.actualGoodsFen !== null && goodsFromLines !== so.actualGoodsFen ? (
                <p role="note" className="text-sm text-amber-700 dark:text-amber-400">
                  Line costs add up to {cny(goodsFromLines)} but the supplier order&apos;s goods cost is {cny(so.actualGoodsFen)}. Check both.
                </p>
              ) : null}
              <TextAreaField label="Notes" name="notes" defaultValue={so.notes ?? ""} maxLength={2000} />
            </ActionForm>

            {so.status === "pending" && status !== "closed" ? (
              <div className="space-y-2">
                <h3 className="text-sm font-medium">Regroup or remove lines</h3>
                {lines
                  .filter((l) => l.line.status === "queued")
                  .map((l) => (
                    <div key={l.line.id} className="flex flex-wrap items-end gap-3 rounded-lg border p-2">
                      <span className="min-w-40 text-sm">
                        #{l.orderNumber} {l.productName} x {l.line.quantity}
                      </span>
                      <ActionForm action={moveBatchItemAction} submitLabel="Move" variant="outline" success="Moved." className="flex flex-wrap items-end gap-2">
                        {hid}
                        <input type="hidden" name="batchItemId" value={l.line.id} />
                        <SelectField label="Supplier" name="supplierId" defaultValue={so.supplierId} options={data.suppliers.map((s) => ({ value: s.id, label: s.name }))} />
                      </ActionForm>
                      <ActionForm action={removeBatchItemAction} submitLabel="Remove from batch" variant="outline" success="Removed." className="flex items-end">
                        {hid}
                        <input type="hidden" name="batchItemId" value={l.line.id} />
                      </ActionForm>
                    </div>
                  ))}
              </div>
            ) : null}
          </Section>
        );
      })}
    </div>
  );
}

export default function BatchPage({ params }: PageProps<"/admin/batches/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <BatchDetail params={params} />
    </Suspense>
  );
}
