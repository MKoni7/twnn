import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { REQUEST_STATUS_LABEL } from "@/components/admin/crm-labels";
import { CheckField, InternalBadge, Section, SelectField, StatusChip, TextAreaField, TextField } from "@/components/admin/fields";
import { cad, dateTime } from "@/components/admin/format";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { CustomRequestStatus, OrderStatus } from "@/contracts/enums";
import { ORDER_STATUS_LABEL } from "@/domain/orders/status-machine";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { getCustomerProfile } from "@/server/services/customers-admin";
import { deletePiiAction, mergeCustomersAction, updateCustomerAction } from "../actions";

export const metadata: Metadata = { title: "Customer", robots: { index: false, follow: false } };

const Stat = ({ label, value, hint }: { label: string; value: string | number; hint?: string }) => (
  <div className="rounded-lg border p-3">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className="text-lg font-semibold">{value}</p>
    {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
  </div>
);

async function CustomerDetail({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const { id } = await params;
  const data = await getCustomerProfile(id);
  if (!data) notFound();
  const { customer: c, metrics: m } = data;
  const merged = Boolean(c.mergedIntoId);
  const erased = Boolean(c.piiDeletedAt);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/admin/customers" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          Customers
        </Link>
        <h1 className="text-2xl font-semibold">
          {c.firstName} {c.lastName}
        </h1>
        <InternalBadge />
        {erased ? <span className="rounded bg-muted px-1.5 py-0.5 text-xs">Personal data deleted {dateTime(c.piiDeletedAt)}</span> : null}
        <span className="text-sm text-muted-foreground">Customer since {dateTime(c.createdAt)}</span>
      </div>

      {merged && data.mergedInto ? (
        <p className="rounded-lg border p-3 text-sm">
          This record was merged into{" "}
          <Link href={`/admin/customers/${data.mergedInto.id}`} className="underline underline-offset-4">
            {data.mergedInto.firstName} {data.mergedInto.lastName}
          </Link>
          . Its orders and requests now belong to that customer.
        </p>
      ) : null}
      {data.mergedFrom.length > 0 ? (
        <p className="rounded-lg border p-3 text-sm">
          Merged duplicates: {data.mergedFrom.map((d) => `${d.firstName} ${d.lastName}`).join(", ")}.
        </p>
      ) : null}

      <section aria-label="Lifetime figures" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Total spend" value={cad(m.totalSpendCents)} hint={`Payments ${cad(m.paidCents)} minus refunds ${cad(m.refundedCents)}`} />
        <Stat label="Orders" value={m.orderCount} hint={`${m.activeOrders} active`} />
        <Stat label="Products ordered" value={m.productCount} hint="Units, excluding cancelled or refunded" />
        <Stat label="Last order" value={m.lastOrderAt ? dateTime(m.lastOrderAt) : "-"} />
        <Stat label="Expected profit (paid orders)" value={cad(m.lifetimeExpectedProfitCents)} hint="Internal estimate" />
        <Stat label="Actual profit (completed orders)" value={cad(m.lifetimeActualProfitCents)} hint="Frozen at completion" />
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Contact details" internal>
          {merged || erased ? (
            <dl className="space-y-1 text-sm">
              <div className="flex gap-2">
                <dt className="w-24 text-muted-foreground">Email</dt>
                <dd>{c.email ?? "-"}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="w-24 text-muted-foreground">Phone</dt>
                <dd>{c.phone ?? "-"}</dd>
              </div>
            </dl>
          ) : (
            <ActionForm action={updateCustomerAction} submitLabel="Save customer" success="Customer saved.">
              <input type="hidden" name="id" value={c.id} />
              <div className="grid gap-3 sm:grid-cols-2">
                <TextField label="First name" name="firstName" defaultValue={c.firstName} required maxLength={80} />
                <TextField label="Last name" name="lastName" defaultValue={c.lastName} required maxLength={80} />
                <TextField label="Email" name="email" type="email" defaultValue={c.email ?? ""} maxLength={254} />
                <TextField label="Phone" name="phone" defaultValue={c.phone ?? ""} maxLength={20} />
                <SelectField
                  label="Preferred contact"
                  name="preferredContact"
                  defaultValue={c.preferredContact}
                  options={[
                    { value: "email", label: "Email" },
                    { value: "sms", label: "SMS" },
                    { value: "whatsapp", label: "WhatsApp" },
                  ]}
                />
                <TextField label="Instagram" name="instagram" defaultValue={c.instagram ?? ""} maxLength={60} />
              </div>
              <TextAreaField label="Notes (internal)" name="notes" defaultValue={c.notes ?? ""} maxLength={2000} />
            </ActionForm>
          )}
        </Section>

        <div className="space-y-4">
          <Section title="Reviews" internal>
            {data.reviews.length === 0 ? (
              <p className="text-sm text-muted-foreground">No reviews yet.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {data.reviews.map((r) => (
                  <li key={r.id}>
                    {r.stars} / 5 on {r.productName} (order #{r.orderNumber}) <StatusChip value={r.status} />
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Custom requests" internal>
            {data.customRequests.length === 0 ? (
              <p className="text-sm text-muted-foreground">No custom requests.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {data.customRequests.map((r) => (
                  <li key={r.id}>
                    <Link href={`/admin/custom-requests/${r.id}`} className="underline-offset-4 hover:underline">
                      {r.reference}
                    </Link>{" "}
                    {r.itemName} <StatusChip value={r.status} label={REQUEST_STATUS_LABEL[r.status as CustomRequestStatus]} />
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>

      <Section title="Order history" internal>
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Total</TableHead>
                <TableHead>Placed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.orders.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">
                    No orders.
                  </TableCell>
                </TableRow>
              ) : null}
              {data.orders.map((o) => (
                <TableRow key={o.number}>
                  <TableCell>
                    <Link href={`/admin/orders/${o.number}`} className="font-medium underline-offset-4 hover:underline">
                      #{o.number}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <StatusChip value={o.status} label={ORDER_STATUS_LABEL[o.status as OrderStatus]} />
                  </TableCell>
                  <TableCell>
                    {cad(o.totalCents)}
                    {o.isEstimate ? <span className="ml-1 text-xs text-muted-foreground">est.</span> : null}
                  </TableCell>
                  <TableCell>{dateTime(o.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Section>

      {!merged && !erased ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Section title="Merge duplicate" internal description="Moves this customer's orders and requests to the customer you choose. This record is kept, marked as merged, and the target survives.">
            <ActionForm action={mergeCustomersAction} submitLabel="Merge into selected customer" variant="destructive" success="Merged. Open the surviving customer to continue.">
              <input type="hidden" name="sourceId" value={c.id} />
              {data.duplicates.length > 0 ? (
                <fieldset className="space-y-1">
                  <legend className="text-xs font-medium">Likely duplicates</legend>
                  {data.duplicates.map((d) => (
                    <label key={d.id} className="flex items-center gap-2 text-sm">
                      <input type="radio" name="targetId" value={d.id} />
                      {d.firstName} {d.lastName} {d.email ? `· ${d.email}` : ""} {d.phone ? `· ${d.phone}` : ""}
                    </label>
                  ))}
                </fieldset>
              ) : (
                <p className="text-sm text-muted-foreground">No likely duplicates found.</p>
              )}
              <TextField label="Or paste the surviving customer's ID" name="targetIdManual" hint="The ID is the last part of that customer's page address." maxLength={36} />
            </ActionForm>
          </Section>

          <Section title="Delete personal data" internal description="Replaces the name with &quot;Deleted&quot; and removes email, phone, Instagram and notes. Orders and payments stay, anonymized. This cannot be undone.">
            <ActionForm action={deletePiiAction} submitLabel="Delete personal data" variant="destructive" success="Personal data deleted.">
              <input type="hidden" name="id" value={c.id} />
              <CheckField label="I confirm this customer asked for their personal data to be deleted" name="confirm" required />
            </ActionForm>
          </Section>
        </div>
      ) : null}
    </div>
  );
}

export default function CustomerPage({ params }: PageProps<"/admin/customers/[id]">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <CustomerDetail params={params} />
    </Suspense>
  );
}
