import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { privateImageUrl } from "@/components/admin/crm-labels";
import { InternalBadge, Section, SelectField, StatusChip, TextField } from "@/components/admin/fields";
import { dateTime } from "@/components/admin/format";
import { ReceiveUnitForm } from "@/components/admin/receive-unit-form";
import { Button } from "@/components/ui/button";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { listWarehouseUnits, type WarehouseUnitRow } from "@/server/services/warehouse-admin";
import { receiveUnitAction, setUnitStatusAction } from "./actions";

export const metadata: Metadata = { title: "Warehouse", robots: { index: false, follow: false } };

const itemName = (u: WarehouseUnitRow) => [u.productName, [u.tierDisplayName, u.size, u.colour].filter(Boolean).join(" · ")].filter(Boolean).join(" — ");
const cancelled = (u: WarehouseUnitRow) => u.itemStatus === "cancelled" || u.itemStatus === "refunded";

function UnitHead({ u }: { u: WarehouseUnitRow }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <div className="text-sm font-medium">
        <Link href={`/admin/orders/${u.orderNumber}`} className="underline underline-offset-4">
          #{u.orderNumber}
        </Link>{" "}
        {itemName(u)} <span className="text-muted-foreground">(unit {u.unitIndex} of {u.quantity})</span>
        {cancelled(u) ? <span className="ml-2 rounded bg-red-500/10 px-1.5 py-0.5 text-xs text-red-700 dark:text-red-400">item cancelled</span> : null}
      </div>
      <div className="text-xs text-muted-foreground">
        {u.batchCode ?? "no batch"} · {u.supplierName ?? "-"}
        {u.weightG ? ` · ${u.weightG} g` : ""}
        {u.boxRemoved ? " · box removed" : ""}
        {u.arrivedAt ? ` · arrived ${dateTime(u.arrivedAt)}` : ""}
      </div>
      {u.qcNotes ? <div className="whitespace-pre-line text-xs">{u.qcNotes}</div> : null}
      {u.photoKeys.length > 0 ? (
        <ul className="flex flex-wrap gap-1 pt-1">
          {u.photoKeys.map((k, i) => (
            <li key={k}>
              <a href={privateImageUrl(k, 1600)} target="_blank" rel="noopener noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={privateImageUrl(k, 400)} alt={`Warehouse photo ${i + 1} of unit ${u.unitIndex}, order ${u.orderNumber}`} loading="lazy" className="size-14 rounded border object-cover" />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Receive({ u, label }: { u: WarehouseUnitRow; label: string }) {
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-sm underline underline-offset-4">{label}</summary>
      <div className="mt-2">
        <ReceiveUnitForm
          unitId={u.id}
          receive={receiveUnitAction}
          defaults={{ weightG: u.weightG, qcStatus: u.status === "qc_issue" ? "qc_issue" : "ready", qcNotes: u.qcNotes, boxRemoved: u.boxRemoved }}
        />
      </div>
    </details>
  );
}

function groupBy<T>(rows: T[], key: (r: T) => string): [string, T[]][] {
  const map = new Map<string, T[]>();
  for (const r of rows) (map.get(key(r)) ?? map.set(key(r), []).get(key(r))!).push(r);
  return [...map];
}

async function Warehouse() {
  await requireAdminPage();
  const units = await listWarehouseUnits();
  const awaiting = units.filter((u) => u.status === "awaiting_arrival");
  const arrived = units.filter((u) => u.status === "arrived");
  const qc = units.filter((u) => u.status === "qc_issue");
  const ready = units.filter((u) => u.status === "ready");
  const readyWeight = ready.reduce((s, u) => s + (u.weightG ?? 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Warehouse</h1>
        <InternalBadge />
      </div>

      <Section title={`Awaiting arrival (${awaiting.length})`} internal description="Units ordered from suppliers that have not reached the China warehouse yet, grouped by batch and supplier.">
        {awaiting.length === 0 ? <p className="text-sm text-muted-foreground">Nothing is on its way to the warehouse.</p> : null}
        {groupBy(awaiting, (u) => `${u.batchCode ?? "No batch"} · ${u.supplierName ?? "-"}`).map(([group, rows]) => (
          <div key={group} className="space-y-2">
            <h3 className="text-sm font-semibold">{group}</h3>
            <ul className="space-y-2">
              {rows.map((u) => (
                <li key={u.id} className="rounded-lg border p-3">
                  <UnitHead u={u} />
                  {cancelled(u) ? (
                    <ActionForm action={setUnitStatusAction} submitLabel="Mark returned" variant="outline" success="Marked returned." className="mt-2 flex flex-wrap items-end gap-2">
                      <input type="hidden" name="warehouseItemId" value={u.id} />
                      <input type="hidden" name="status" value="returned" />
                      <TextField label="Note" name="note" required maxLength={500} />
                    </ActionForm>
                  ) : (
                    <Receive u={u} label="Receive this unit" />
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Section>

      <Section title={`Received, not yet cleared (${arrived.length})`} internal description="Weighed but not marked ready. Mark them ready, or flag a quality issue.">
        {arrived.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : null}
        <ul className="space-y-2">
          {arrived.map((u) => (
            <li key={u.id} className="rounded-lg border p-3">
              <UnitHead u={u} />
              <Receive u={u} label="Update receipt" />
            </li>
          ))}
        </ul>
      </Section>

      <Section title={`Quality issues (${qc.length})`} internal description="An item with a quality issue cannot join consolidation until every unit is resolved. Returns and replacements are tracked here with notes; nothing is automated.">
        {qc.length === 0 ? <p className="text-sm text-muted-foreground">No open quality issues.</p> : null}
        <ul className="space-y-2">
          {qc.map((u) => (
            <li key={u.id} className="space-y-2 rounded-lg border p-3">
              <UnitHead u={u} />
              <ActionForm action={setUnitStatusAction} submitLabel="Update unit" variant="outline" success="Unit updated." className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="warehouseItemId" value={u.id} />
                <SelectField
                  label="Resolution"
                  name="status"
                  options={[
                    { value: "ready", label: "Resolved, ready for consolidation" },
                    { value: "returned", label: "Returned to supplier" },
                  ]}
                />
                <TextField label="Note" name="note" required maxLength={500} />
              </ActionForm>
              <Receive u={u} label="Re-weigh or add photos" />
            </li>
          ))}
        </ul>
      </Section>

      <Section title={`Ready for consolidation (${ready.length})`} internal description="Units cleared for an international haul, grouped by order.">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="font-medium">Running total: {readyWeight} g ({(readyWeight / 1000).toFixed(3)} kg)</span>
          <Button asChild size="sm" variant="outline">
            <Link href="/admin/hauls">Create a haul</Link>
          </Button>
        </div>
        {ready.length === 0 ? <p className="text-sm text-muted-foreground">No units are ready.</p> : null}
        {groupBy(ready, (u) => String(u.orderNumber)).map(([num, rows]) => (
          <div key={num} className="rounded-lg border p-3">
            <h3 className="mb-2 text-sm font-semibold">
              <Link href={`/admin/orders/${num}`} className="underline underline-offset-4">
                Order #{num}
              </Link>{" "}
              <span className="font-normal text-muted-foreground">{rows.reduce((s, u) => s + (u.weightG ?? 0), 0)} g</span>
            </h3>
            <ul className="space-y-2">
              {rows.map((u) => (
                <li key={u.id}>
                  <div className="flex flex-wrap items-start gap-3">
                    <StatusChip value="ready" />
                    <UnitHead u={u} />
                  </div>
                  <Receive u={u} label="Edit receipt" />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Section>
    </div>
  );
}

export default function WarehousePage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <Warehouse />
    </Suspense>
  );
}
