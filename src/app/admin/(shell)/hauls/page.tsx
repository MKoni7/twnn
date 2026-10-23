import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { InternalBadge, Section, SelectField, StatusChip, TextField } from "@/components/admin/fields";
import { dateTime } from "@/components/admin/format";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { listHauls, listRouteOptions, STALE_HAUL_DAYS } from "@/server/services/hauls-admin";
import { listReadyUnits } from "@/server/services/warehouse-admin";
import { createHaulAction } from "./actions";

export const metadata: Metadata = { title: "Hauls", robots: { index: false, follow: false } };

async function Hauls() {
  await requireAdminPage();
  const [hauls, routes, ready] = await Promise.all([listHauls(), listRouteOptions(), listReadyUnits()]);
  const byOrder = new Map<number, typeof ready>();
  for (const u of ready) byOrder.set(u.orderNumber, [...(byOrder.get(u.orderNumber) ?? []), u]);
  const readyWeight = ready.reduce((s, u) => s + (u.weightG ?? 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Hauls</h1>
        <InternalBadge />
      </div>
      <p className="text-sm text-muted-foreground">International parcels built from ready warehouse units. Hauls are separate from purchasing batches: an item&apos;s batch never decides its haul.</p>

      <Section title={`Create a haul from ready units (${ready.length} ready, ${readyWeight} g)`} internal>
        {ready.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No units are ready. Receive units and mark them ready on the{" "}
            <Link href="/admin/warehouse" className="underline underline-offset-4">
              Warehouse
            </Link>{" "}
            page first.
          </p>
        ) : routes.length === 0 ? (
          <p className="text-sm">
            Add an active shipping route in{" "}
            <Link href="/admin/settings/routes" className="underline underline-offset-4">
              Settings
            </Link>{" "}
            first.
          </p>
        ) : (
          <ActionForm action={createHaulAction} submitLabel="Create haul" success="Haul created.">
            <div className="grid gap-3 sm:grid-cols-3">
              <SelectField label="Route" name="routeId" options={routes.map((r) => ({ value: r.id, label: `${r.name} (${r.routeClass.replace(/_/g, " ")})` }))} />
              <TextField label="Code (optional)" name="code" maxLength={40} hint="Leave empty for H-YYYY-MM-A." />
            </div>
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium">Units to include</legend>
              {[...byOrder].map(([num, rows]) => (
                <div key={num} className="rounded-lg border p-2">
                  <div className="text-sm font-medium">Order #{num}</div>
                  <ul className="mt-1 space-y-1">
                    {rows.map((u) => (
                      <li key={u.id}>
                        <label className="flex items-center gap-2 text-sm">
                          <input type="checkbox" name="unit" value={u.id} className="size-4" />
                          <span>
                            {u.productName} (unit {u.unitIndex} of {u.quantity}) · {u.weightG} g
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </fieldset>
          </ActionForm>
        )}
      </Section>

      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Haul</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Route</TableHead>
              <TableHead>Orders / units</TableHead>
              <TableHead>Warehouse weight</TableHead>
              <TableHead>Tracking</TableHead>
              <TableHead>Shipped</TableHead>
              <TableHead>Arrived</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {hauls.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                  No hauls yet.
                </TableCell>
              </TableRow>
            ) : null}
            {hauls.map((h) => (
              <TableRow key={h.id}>
                <TableCell>
                  <Link href={`/admin/hauls/${h.id}`} className="font-medium underline-offset-4 hover:underline">
                    {h.code}
                  </Link>
                </TableCell>
                <TableCell>
                  <StatusChip value={h.status} />
                  {h.stale ? <span className="mt-1 block text-xs text-red-700 dark:text-red-400">No arrival {STALE_HAUL_DAYS}+ days after shipping</span> : null}
                </TableCell>
                <TableCell>
                  {h.routeName}
                  <span className="block text-xs text-muted-foreground">{h.routeClass.replace(/_/g, " ")}</span>
                </TableCell>
                <TableCell>
                  {h.orderCount} / {h.unitCount}
                </TableCell>
                <TableCell>{h.warehouseWeightG ?? 0} g</TableCell>
                <TableCell>{h.trackingNumber ?? "-"}</TableCell>
                <TableCell className="text-xs">{dateTime(h.shippedAt)}</TableCell>
                <TableCell className="text-xs">{dateTime(h.arrivedAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

export default function HaulsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <Hauls />
    </Suspense>
  );
}
