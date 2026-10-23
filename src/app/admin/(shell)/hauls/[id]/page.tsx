import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { CheckField, InternalBadge, Section, SelectField, StatusChip, TextAreaField, TextField } from "@/components/admin/fields";
import { amountText, cad, dateTime } from "@/components/admin/format";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { HaulStatus } from "@/contracts/enums";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { getHaul, STALE_HAUL_DAYS } from "@/server/services/hauls-admin";
import { listReadyUnits } from "@/server/services/warehouse-admin";
import { haulUnitsAction, transitionHaulAction, updateHaulAction } from "../actions";

export const metadata: Metadata = { title: "Haul", robots: { index: false, follow: false } };

const NEXT: Record<HaulStatus, { to: HaulStatus; label: string; email?: boolean; variant?: "default" | "outline" }[]> = {
  draft: [{ to: "packing", label: "Start packing" }],
  packing: [
    { to: "shipped", label: "Mark shipped", email: true },
    { to: "draft", label: "Back to draft", variant: "outline" },
  ],
  shipped: [
    { to: "in_transit", label: "Mark in transit" },
    { to: "arrived", label: "Mark arrived", email: true, variant: "outline" },
  ],
  in_transit: [{ to: "arrived", label: "Mark arrived", email: true }],
  arrived: [{ to: "closed", label: "Close haul (lock costs)" }],
  closed: [{ to: "arrived", label: "Re-open haul", variant: "outline" }],
};

const CURRENCY_MINOR_LABEL = { CNY: "CNY", USD: "USD" } as const;

async function HaulDetail({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const data = await getHaul(id);
  if (!data) notFound();
  const { haul, alloc } = data;
  const status = haul.status as HaulStatus;
  const closed = status === "closed";
  const editableUnits = status === "draft" || status === "packing";
  const ready = editableUnits ? await listReadyUnits() : [];
  const cur = CURRENCY_MINOR_LABEL[haul.costCurrency as "CNY" | "USD"];
  const serviceRows = [...data.services.map((s) => ({ name: s.name, amount: amountText(s.amountMinor) })), { name: "", amount: "" }, { name: "", amount: "" }];
  const stale = data.stale;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/admin/hauls" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          Hauls
        </Link>
        <h1 className="text-2xl font-semibold">{haul.code}</h1>
        <StatusChip value={status} />
        <InternalBadge />
        <span className="text-sm text-muted-foreground">
          {haul.routeName} ({haul.routeClass.replace(/_/g, " ")})
        </span>
      </div>
      {stale ? (
        <p role="note" className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm">
          Shipped {dateTime(haul.shippedAt)} with no arrival recorded after {STALE_HAUL_DAYS} days. Check the carrier.
        </p>
      ) : null}

      <Section title="Status" internal description={closed ? "The haul is closed: costs are locked and allocation is final. Re-opening is recorded in the audit log." : "Status changes update the units and every linked order, and add a customer-visible update."}>
        <dl className="grid gap-2 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-muted-foreground">Shipped</dt>
            <dd>{dateTime(haul.shippedAt)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Arrived</dt>
            <dd>{dateTime(haul.arrivedAt)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Tracking</dt>
            <dd>{haul.trackingNumber ?? "-"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Units / warehouse weight</dt>
            <dd>
              {alloc.units.length} / {haul.warehouseWeightG ?? 0} g
            </dd>
          </div>
        </dl>
        <div className="flex flex-wrap gap-4">
          {NEXT[status].map((n) => (
            <ActionForm key={n.to + n.label} action={transitionHaulAction} submitLabel={n.label} variant={n.variant ?? "default"} success="Haul updated." className="flex flex-wrap items-center gap-3">
              <input type="hidden" name="id" value={haul.id} />
              <input type="hidden" name="to" value={n.to} />
              {n.email ? <CheckField label="Email affected customers" name="sendEmail" defaultChecked /> : null}
            </ActionForm>
          ))}
        </div>
        {status === "packing" && !haul.trackingNumber ? <p className="text-xs text-muted-foreground">Save the tracking number below before marking shipped so customers see it.</p> : null}
      </Section>

      <Section title="Costs, weights and tracking" internal description={closed ? "Locked while closed." : `Amounts are in the haul currency. Final freight = initial − refund. For USD the FX rate defaults to the market rate × bank multiplier from settings.`}>
        <ActionForm action={updateHaulAction} submitLabel="Save haul" success="Haul saved." hideSubmit={closed}>
          <input type="hidden" name="id" value={haul.id} />
          <fieldset disabled={closed} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-4">
              <SelectField
                label="Cost currency"
                name="costCurrency"
                defaultValue={haul.costCurrency}
                options={[
                  { value: "CNY", label: "CNY" },
                  { value: "USD", label: "USD" },
                ]}
              />
              <TextField label={`Initial freight (${cur})`} name="initialFreight" inputMode="decimal" defaultValue={amountText(haul.initialFreightMinor)} />
              <TextField label={`Refund (${cur})`} name="refund" inputMode="decimal" defaultValue={amountText(haul.refundMinor)} />
              <TextField label="Actual FX rate to CAD" name="actualFxToCadRate" inputMode="decimal" defaultValue={haul.actualFxToCadRate ?? ""} hint="CAD per 1 unit of the haul currency." />
            </div>
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium">Value-added services ({cur})</legend>
              {serviceRows.map((s, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-4">
                  <TextField label={i === 0 ? "Service" : ""} name={`service.${i}.name`} defaultValue={s.name} maxLength={80} placeholder="e.g. Corner protection" className="sm:col-span-2" />
                  <TextField label={i === 0 ? "Amount" : ""} name={`service.${i}.amount`} inputMode="decimal" defaultValue={s.amount} />
                </div>
              ))}
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-4">
              <TextField label="Length (cm)" name="lengthCm" inputMode="decimal" defaultValue={haul.lengthCm ?? ""} />
              <TextField label="Width (cm)" name="widthCm" inputMode="decimal" defaultValue={haul.widthCm ?? ""} />
              <TextField label="Height (cm)" name="heightCm" inputMode="decimal" defaultValue={haul.heightCm ?? ""} />
              <TextField label="Other direct costs (CAD)" name="otherDirectCosts" inputMode="decimal" defaultValue={amountText(haul.otherDirectCostsCents)} />
              <TextField label="Final parcel weight (g)" name="actualWeightG" type="number" min={0} defaultValue={haul.actualWeightG ?? ""} />
              <TextField label="Chargeable weight (g)" name="chargeableWeightG" type="number" min={0} defaultValue={haul.chargeableWeightG ?? ""} />
              <TextField label="Tracking number" name="trackingNumber" defaultValue={haul.trackingNumber ?? ""} maxLength={80} />
              <TextField label="Carrier tracking URL (https)" name="carrierTrackingUrl" defaultValue={haul.carrierTrackingUrl ?? ""} maxLength={2000} />
            </div>
            <TextAreaField label="Notes" name="notes" defaultValue={haul.notes ?? ""} maxLength={2000} />
          </fieldset>
        </ActionForm>

        <dl className="grid gap-2 rounded-lg border p-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Final freight ({cur})</dt>
            <dd className="font-medium">{amountText(data.finalFreightMinor)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Final freight (CAD)</dt>
            <dd className="font-medium">{alloc.finalFreightCadCents === null ? "needs FX rate" : cad(alloc.finalFreightCadCents)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Services (CAD)</dt>
            <dd className="font-medium">{alloc.servicesCadCents === null ? "needs FX rate" : cad(alloc.servicesCadCents)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Volumetric weight (reference only)</dt>
            <dd>{haul.volumetricWeightG === null ? "-" : `${haul.volumetricWeightG} g (${(haul.volumetricWeightG / 1000).toFixed(3)} kg)`}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Freight per kg of final weight</dt>
            <dd>
              {data.perKgNative ? `${cur} ${data.perKgNative}/kg` : "-"}
              {data.perKgCad ? ` · CAD ${data.perKgCad}/kg` : ""}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Warehouse weight of units</dt>
            <dd>{haul.warehouseWeightG ?? 0} g</dd>
          </div>
        </dl>
      </Section>

      <Section title="Allocation preview per order" internal description="Share = the order's unit warehouse weight ÷ the haul's unit weight (D-11). Cents are split by largest remainder, so each column sums exactly to its total.">
        {alloc.issues.length > 0 ? <p className="text-sm text-amber-700 dark:text-amber-400">{alloc.issues.join(" ")}</p> : null}
        {data.allocation.length > 0 ? (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order</TableHead>
                  <TableHead>Weight</TableHead>
                  <TableHead>Share</TableHead>
                  <TableHead>Freight</TableHead>
                  <TableHead>Services</TableHead>
                  <TableHead>Other</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.allocation.map((o) => (
                  <TableRow key={o.orderId}>
                    <TableCell>
                      <Link href={`/admin/orders/${o.orderNumber}`} className="underline underline-offset-4">
                        #{o.orderNumber}
                      </Link>
                    </TableCell>
                    <TableCell>{o.weightG} g</TableCell>
                    <TableCell>{(Number(o.share) * 100).toFixed(2)}%</TableCell>
                    <TableCell>{cad(o.freightCents)}</TableCell>
                    <TableCell>{cad(o.servicesCents)}</TableCell>
                    <TableCell>{cad(o.otherCents)}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="font-medium">
                  <TableCell>Total</TableCell>
                  <TableCell>{alloc.totalWeightG} g</TableCell>
                  <TableCell>100%</TableCell>
                  <TableCell>{cad(data.allocation.reduce((s, o) => s + o.freightCents, 0))}</TableCell>
                  <TableCell>{cad(data.allocation.reduce((s, o) => s + o.servicesCents, 0))}</TableCell>
                  <TableCell>{cad(data.allocation.reduce((s, o) => s + o.otherCents, 0))}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing to allocate yet.</p>
        )}
      </Section>

      <Section title={`Units (${alloc.units.length})`} internal>
        {editableUnits && alloc.units.length > 0 ? (
          <ActionForm action={haulUnitsAction} submitLabel="Remove selected units" variant="outline" success="Units removed.">
            <input type="hidden" name="haulId" value={haul.id} />
            <input type="hidden" name="action" value="remove" />
            <UnitList units={alloc.units} selectable />
          </ActionForm>
        ) : (
          <UnitList units={alloc.units} />
        )}
        {editableUnits ? (
          <ActionForm action={haulUnitsAction} submitLabel="Add selected units" success="Units added.">
            <input type="hidden" name="haulId" value={haul.id} />
            <input type="hidden" name="action" value="add" />
            <h3 className="text-sm font-medium">Ready units you can add</h3>
            {ready.length === 0 ? <p className="text-sm text-muted-foreground">No other units are ready.</p> : null}
            <ul className="space-y-1">
              {ready.map((u) => (
                <li key={u.id}>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="unit" value={u.id} className="size-4" />
                    #{u.orderNumber} {u.productName} (unit {u.unitIndex} of {u.quantity}) · {u.weightG} g
                  </label>
                </li>
              ))}
            </ul>
          </ActionForm>
        ) : null}
      </Section>
    </div>
  );
}

function UnitList({ units, selectable }: { units: { unitId: string; orderNumber: number; productName: string; unitIndex: number; weightG: number | null }[]; selectable?: boolean }) {
  if (units.length === 0) return <p className="text-sm text-muted-foreground">No units in this haul.</p>;
  return (
    <ul className="space-y-1">
      {units.map((u) => (
        <li key={u.unitId}>
          <label className="flex items-center gap-2 text-sm">
            {selectable ? <input type="checkbox" name="unit" value={u.unitId} className="size-4" aria-label={`Select ${u.productName} unit ${u.unitIndex}, order ${u.orderNumber}`} /> : null}
            <Link href={`/admin/orders/${u.orderNumber}`} className="underline underline-offset-4">
              #{u.orderNumber}
            </Link>{" "}
            {u.productName} (unit {u.unitIndex}) · {u.weightG ?? 0} g
          </label>
        </li>
      ))}
    </ul>
  );
}

export default function HaulPage({ params }: PageProps<"/admin/hauls/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <HaulDetail params={params} />
    </Suspense>
  );
}
