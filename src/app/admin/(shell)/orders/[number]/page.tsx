import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { CheckField, InternalBadge, SelectField, Section, StatusChip, TextAreaField, TextField } from "@/components/admin/fields";
import { amountText, cad, cny, dateTime } from "@/components/admin/format";
import { OrderTokenPanel } from "@/components/admin/order-token-panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { OrderStatus } from "@/contracts/enums";
import { ITEM_STATUS_LABEL, ORDER_STATUS_LABEL, SNAPSHOT_EDITABLE_STATUSES } from "@/domain/orders/status-machine";
import type { ItemFulfillmentStatus } from "@/contracts/enums";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { getOrderFulfillment } from "@/server/services/fulfillment-queries";
import { getAdminOrder } from "@/server/services/orders-admin-queries";
import {
  addNoteAction,
  cancelItemAction,
  cancelOrderAction,
  confirmQuoteAction,
  deliveryMethodAction,
  recordAcceptanceAction,
  recordPaymentAction,
  resendEmailAction,
  retryEmailAction,
  saveQuoteAction,
  reopenProfitAction,
  tokenActionAction,
  transitionAction,
} from "../actions";

export const metadata: Metadata = { title: "Order", robots: { index: false, follow: false } };

const hidden = (orderId: string, number: number) => (
  <>
    <input type="hidden" name="orderId" value={orderId} />
    <input type="hidden" name="number" value={number} />
  </>
);

async function OrderDetail({ params }: { params: Promise<{ number: string }> }) {
  await requireAdminPage();
  const { number: raw } = await params;
  if (!/^\d{4,12}$/.test(raw)) notFound();
  const data = await getAdminOrder(Number(raw));
  if (!data) notFound();
  const { order, customer, items } = data;
  const links = data.contactLinks;
  const status = order.status as OrderStatus;
  const editable = SNAPSHOT_EDITABLE_STATUSES.includes(status);
  const active = items.filter((i) => i.fulfillmentStatus !== "cancelled" && i.fulfillmentStatus !== "refunded");
  const removed = items.filter((i) => i.fulfillmentStatus === "cancelled" || i.fulfillmentStatus === "refunded");
  const afterPayment = status === "paid" || status === "ready";
  const open = status !== "completed" && status !== "cancelled";
  const hasActiveToken = data.tokens.some((t) => !t.revokedAt);
  const revising = status === "quote_confirmed" || status === "awaiting_payment";
  const logisticsDefault = order.quotedLogisticsCents ?? order.estLogisticsCents;
  const adjustmentRows = [...data.currentAdjustments.map((a) => ({ kind: a.kind, amount: amountText(a.amountCents), reason: a.reason })), { kind: "fee", amount: "", reason: "" }, { kind: "fee", amount: "", reason: "" }];
  const paidDue = (order.quotedTotalCents ?? 0) - data.paidCents;
  const ful = order.paidAt ? await getOrderFulfillment({ id: order.id, status }, items.map((i) => i.id)) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/admin/orders" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          Orders
        </Link>
        <h1 className="text-2xl font-semibold">Order #{order.number}</h1>
        <StatusChip value={status} label={ORDER_STATUS_LABEL[status]} />
        <InternalBadge />
        {order.customerNote?.startsWith("[Urgent]") ? <span className="rounded bg-red-500/10 px-1.5 py-0.5 text-xs text-red-700 dark:text-red-400">Urgent</span> : null}
        <span className="text-sm text-muted-foreground">Placed {dateTime(order.createdAt)}</span>
      </div>

      {data.contactDifferences.length > 0 ? (
        <p role="note" className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
          Contact details differ from the customer record ({data.contactDifferences.join(", ")}). Emails for this order go to the address submitted with it
          ({order.contactEmail ?? "none"}). Review the{" "}
          <Link href={`/admin/customers/${customer.id}`} className="underline underline-offset-4">
            customer record
          </Link>{" "}
          and update or merge it manually.
        </p>
      ) : null}
      {status === "quote_confirmed" && order.quoteExpiresAt ? (
        <p className="rounded-lg border p-3 text-sm">
          Quote revision {order.quoteRevision} is waiting for the customer. It expires {dateTime(order.quoteExpiresAt)}.
        </p>
      ) : null}
      {status === "awaiting_payment" ? (
        <p className="rounded-lg border p-3 text-sm">
          Accepted revision {order.quoteAcceptedRevision} ({order.quoteAcceptedVia === "admin_recorded" ? "recorded by admin" : "by customer"}) {dateTime(order.quoteAcceptedAt)}. Outstanding: {cad(Math.max(0, paidDue))}.
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="Customer" internal>
          <p className="font-medium">
            {customer.firstName} {customer.lastName}
          </p>
          <dl className="space-y-1 text-sm">
            <div className="flex gap-2">
              <dt className="w-24 text-muted-foreground">Email</dt>
              <dd>{customer.email ?? "-"}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-24 text-muted-foreground">Phone</dt>
              <dd>{customer.phone ?? "-"}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-24 text-muted-foreground">Prefers</dt>
              <dd>{customer.preferredContact}</dd>
            </div>
            {customer.instagram ? (
              <div className="flex gap-2">
                <dt className="w-24 text-muted-foreground">Instagram</dt>
                <dd>{customer.instagram}</dd>
              </div>
            ) : null}
          </dl>
          <div className="flex flex-wrap gap-2 text-sm">
            {links.mailto ? (
              <a className="rounded-lg border px-2.5 py-1 hover:bg-muted" href={links.mailto}>
                Email
              </a>
            ) : null}
            {links.sms ? (
              <a className="rounded-lg border px-2.5 py-1 hover:bg-muted" href={links.sms}>
                SMS
              </a>
            ) : null}
            {links.whatsapp ? (
              <a className="rounded-lg border px-2.5 py-1 hover:bg-muted" href={links.whatsapp} target="_blank" rel="noopener noreferrer">
                WhatsApp
              </a>
            ) : null}
            {!links.mailto && !links.sms && !links.whatsapp ? <span className="text-muted-foreground">No contact channels on file.</span> : null}
          </div>
          <p className="text-xs text-muted-foreground">Prefilled links open your own mail or messaging app. Nothing is sent automatically.</p>
          {order.customerNote ? (
            <div>
              <p className="text-xs font-medium">Customer note</p>
              <p className="whitespace-pre-line text-sm">{order.customerNote}</p>
            </div>
          ) : null}
        </Section>

        <Section title="Estimate at submission" internal description="Snapshot taken when the request was submitted. It never changes.">
          <dl className="space-y-1 text-sm">
            <div className="flex justify-between"><dt>Products</dt><dd>{cad(order.estSubtotalCents)}</dd></div>
            <div className="flex justify-between"><dt>Logistics (standard)</dt><dd>{cad(order.estLogisticsCents)}</dd></div>
            <div className="flex justify-between font-medium"><dt>Estimated total</dt><dd>{cad(order.estTotalCents)}</dd></div>
            <div className="flex justify-between text-muted-foreground"><dt>Estimated weight</dt><dd>{order.estWeightG} g</dd></div>
            <div className="flex justify-between text-muted-foreground"><dt>Settings version</dt><dd>#{order.settingsVersionId}</dd></div>
          </dl>
        </Section>

        <Section title="Expected profit" internal description="Engine output for the current quote figures (freight cost estimate from settings).">
          {order.quotedTotalCents === null ? (
            <p className="text-sm text-muted-foreground">Appears once the quote is saved.</p>
          ) : (
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between"><dt>Product profit</dt><dd>{cad(order.expectedProductProfitCents)}</dd></div>
              <div className="flex justify-between"><dt>Shipping profit</dt><dd>{cad(order.expectedShippingProfitCents)}</dd></div>
              <div className="flex justify-between font-medium"><dt>Gross profit</dt><dd>{cad(order.expectedGrossProfitCents)}</dd></div>
              <div className="flex justify-between text-muted-foreground"><dt>Est. freight cost</dt><dd>{cad(order.estFreightCostCents)}</dd></div>
              <div className="flex justify-between text-muted-foreground"><dt>Freight rate</dt><dd>CAD {data.freightRateCadPerKg}/kg</dd></div>
            </dl>
          )}
        </Section>
      </div>

      <Section
        title={revising ? `Quote (revision ${order.quoteRevision})` : "Quote"}
        internal
        description={
          editable
            ? revising
              ? "Saving changes creates a new revision, resets the expiry and emails the customer. The customer must accept again."
              : "Draft: nothing is visible to the customer until you confirm the quote."
            : "The quote can no longer be edited at this stage."
        }
      >
        {editable ? (
          <ActionForm action={saveQuoteAction} submitLabel={revising ? `Save as revision ${order.quoteRevision + 1}` : "Save draft"} success={revising ? "New revision saved." : "Draft saved."}>
            {hidden(order.id, order.number)}
            <input type="hidden" name="expectedRevision" value={order.quoteRevision} />
            <div className="overflow-x-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead>
                    <TableHead>Source cost (internal)</TableHead>
                    <TableHead>Recommended</TableHead>
                    <TableHead>Qty</TableHead>
                    <TableHead>Quoted unit (CAD)</TableHead>
                    <TableHead>Line total</TableHead>
                    <TableHead>Remove</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {active.map((i, idx) => (
                    <TableRow key={i.id}>
                      <TableCell>
                        <input type="hidden" name={`line.${idx}.id`} value={i.id} />
                        <div className="font-medium">{i.productName}</div>
                        <div className="text-xs text-muted-foreground">{[i.tierDisplayName, i.size, i.colour].filter(Boolean).join(" · ")}</div>
                      </TableCell>
                      <TableCell className="text-xs">
                        {cny(i.estUnitCostFen)} + {cny(i.estUnitDomesticFen)} domestic
                        <div className="text-muted-foreground">acq. {cad(i.estUnitAcquisitionCents)} · {i.valueTier} · wt {i.estUnitWeightG} g ({i.weightSource})</div>
                      </TableCell>
                      <TableCell className="text-xs">{cad(i.recommendedUnitPriceCents)}</TableCell>
                      <TableCell>
                        <input name={`line.${idx}.qty`} type="number" min={1} max={20} defaultValue={i.quantity} aria-label={`Quantity for ${i.productName}`} className="w-16 rounded-lg border bg-background px-2 py-1 text-sm" />
                      </TableCell>
                      <TableCell>
                        <input name={`line.${idx}.price`} inputMode="decimal" defaultValue={amountText(i.unitPriceCents)} aria-label={`Unit price for ${i.productName}`} className="w-24 rounded-lg border bg-background px-2 py-1 text-sm" />
                      </TableCell>
                      <TableCell>{cad(i.lineTotalCents)}</TableCell>
                      <TableCell>
                        <input name={`line.${idx}.remove`} type="checkbox" aria-label={`Remove ${i.productName}`} className="size-4" />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <div className="grid gap-3 sm:grid-cols-4">
              <SelectField
                label="Shipping class"
                name="shippingClass"
                defaultValue={order.shippingClass}
                options={[
                  { value: "standard", label: "Standard" },
                  { value: "priority", label: "Priority" },
                ]}
              />
              <TextField
                label="Customer logistics (CAD)"
                name="logistics"
                inputMode="decimal"
                defaultValue={amountText(logisticsDefault)}
                hint={data.standardEstimateCents === null ? undefined : `Standard estimate for current lines: ${cad(data.standardEstimateCents)}`}
                required
              />
              <TextField label="Priority route cost (CAD)" name="priorityRouteCost" inputMode="decimal" hint="Priority only: actual route cost" />
              <TextField
                label="Priority multiplier"
                name="priorityMultiplier"
                inputMode="decimal"
                defaultValue={String(data.priorityMultiplier.default)}
                hint={`Allowed ${data.priorityMultiplier.min} to ${data.priorityMultiplier.max}; charge = route cost x multiplier. Edit the logistics field to override.`}
              />
            </div>

            <fieldset className="space-y-2">
              <legend className="text-xs font-medium">Adjustments (visible to the customer; negative amounts are discounts)</legend>
              {adjustmentRows.map((a, idx) => (
                <div key={idx} className="grid gap-2 sm:grid-cols-6">
                  <SelectField
                    label={idx === 0 ? "Kind" : ""}
                    name={`adj.${idx}.kind`}
                    defaultValue={a.kind}
                    options={[
                      { value: "fee", label: "Fee (duty, tax, service)" },
                      { value: "discount", label: "Discount" },
                      { value: "other", label: "Other" },
                      { value: "refund", label: "Refund / credit" },
                    ]}
                    className="sm:col-span-2"
                  />
                  <TextField label={idx === 0 ? "Amount (CAD)" : ""} name={`adj.${idx}.amount`} inputMode="decimal" defaultValue={a.amount} placeholder="-5.00" />
                  <TextField label={idx === 0 ? "Reason shown to customer" : ""} name={`adj.${idx}.reason`} defaultValue={a.reason} className="sm:col-span-3" maxLength={300} />
                </div>
              ))}
            </fieldset>
            <TextAreaField label="Internal notes" name="adminNotes" defaultValue={order.adminNotes ?? ""} maxLength={2000} />
          </ActionForm>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead>Source cost (internal)</TableHead>
                  <TableHead>Qty</TableHead>
                  <TableHead>Unit</TableHead>
                  <TableHead>Line total</TableHead>
                  <TableHead>Fulfillment</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell>
                      <div className="font-medium">{i.productName}</div>
                      <div className="text-xs text-muted-foreground">{[i.tierDisplayName, i.size, i.colour].filter(Boolean).join(" · ")}</div>
                    </TableCell>
                    <TableCell className="text-xs">
                      {cny(i.estUnitCostFen)} + {cny(i.estUnitDomesticFen)}
                    </TableCell>
                    <TableCell>{i.quantity}</TableCell>
                    <TableCell>{cad(i.unitPriceCents)}</TableCell>
                    <TableCell>{cad(i.lineTotalCents)}</TableCell>
                    <TableCell>{ITEM_STATUS_LABEL[i.fulfillmentStatus as ItemFulfillmentStatus]}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        {removed.length > 0 && editable ? (
          <p className="text-sm text-muted-foreground">Removed lines: {removed.map((i) => i.productName).join(", ")}</p>
        ) : null}

        <dl className="ml-auto max-w-xs space-y-1 text-sm">
          <div className="flex justify-between"><dt>Subtotal</dt><dd>{cad(order.quotedSubtotalCents)}</dd></div>
          <div className="flex justify-between"><dt>Logistics ({order.shippingClass})</dt><dd>{cad(order.quotedLogisticsCents)}</dd></div>
          <div className="flex justify-between"><dt>Adjustments</dt><dd>{cad(order.adjustmentsTotalCents)}</dd></div>
          <div className="flex justify-between border-t pt-1 font-semibold"><dt>Quote total</dt><dd>{cad(order.quotedTotalCents)}</dd></div>
        </dl>
      </Section>

      <Section title="Actions" internal>
        <div className="grid gap-4 lg:grid-cols-2">
          {status === "request_submitted" ? (
            <ActionForm action={confirmQuoteAction} submitLabel="Confirm quote" success="Quote confirmed.">
              {hidden(order.id, order.number)}
              <input type="hidden" name="expectedRevision" value={order.quoteRevision} />
              <p className="text-sm">Publishes revision 1 to the customer, valid for {data.expiryDays} days. Save your draft above first.</p>
              <CheckField label="Email the quote to the customer" name="sendEmail" defaultChecked />
            </ActionForm>
          ) : null}

          {status === "quote_expired" ? (
            <ActionForm action={transitionAction} submitLabel="Re-issue quote" success="Quote re-issued.">
              {hidden(order.id, order.number)}
              <input type="hidden" name="action" value="reissue_quote" />
              <p className="text-sm">Publishes the same quote again as revision {order.quoteRevision + 1} with a fresh expiry.</p>
              <CheckField label="Email the quote to the customer" name="sendEmail" defaultChecked />
            </ActionForm>
          ) : null}

          {status === "quote_confirmed" ? (
            <ActionForm action={recordAcceptanceAction} submitLabel="Record acceptance" success="Acceptance recorded." variant="outline">
              {hidden(order.id, order.number)}
              <input type="hidden" name="revision" value={order.quoteRevision} />
              <p className="text-sm">The customer agreed to revision {order.quoteRevision} by phone, message or in person.</p>
              <TextField label="How and when (internal)" name="note" required maxLength={500} placeholder="e.g. WhatsApp, Oct 22" />
            </ActionForm>
          ) : null}

          {status === "awaiting_payment" || status === "paid" ? (
            <ActionForm action={recordPaymentAction} submitLabel="Record payment" success="Payment recorded.">
              {hidden(order.id, order.number)}
              <p className="text-sm">
                Paid so far {cad(data.paidCents)} of {cad(order.quotedTotalCents)}. The order becomes Paid once payments cover the quote total.
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <TextField label="Amount (CAD)" name="amount" inputMode="decimal" required defaultValue={status === "awaiting_payment" && paidDue > 0 ? amountText(paidDue) : ""} />
                <SelectField
                  label="Method"
                  name="method"
                  options={[
                    { value: "etransfer", label: "Interac e-Transfer" },
                    { value: "cash", label: "Cash" },
                    { value: "other", label: "Other" },
                  ]}
                />
                <TextField label="Reference" name="reference" maxLength={120} />
              </div>
              <TextField label="Notes (internal)" name="notes" maxLength={500} />
              <CheckField label="Email a payment receipt when the order becomes paid" name="sendEmail" defaultChecked />
            </ActionForm>
          ) : null}

          {status === "paid" ? (
            <ActionForm action={transitionAction} submitLabel="Mark ready" success="Marked ready." variant="outline">
              {hidden(order.id, order.number)}
              <input type="hidden" name="action" value="mark_ready" />
              <p className="text-sm">Requires every active item to have arrived (its haul marked arrived). The customer gets the pickup/delivery note from settings.</p>
              <CheckField label="Email the customer" name="sendEmail" defaultChecked />
            </ActionForm>
          ) : null}

          {status === "ready" ? (
            <ActionForm action={transitionAction} submitLabel="Complete order" success="Order completed." variant="outline">
              {hidden(order.id, order.number)}
              <input type="hidden" name="action" value="complete" />
              <p className="text-sm">Completion freezes the actual profit figures and asks the customer for a review.</p>
              {ful?.profit.incomplete ? (
                <div role="note" className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
                  <p className="font-medium">Actual profit is incomplete. Missing:</p>
                  <ul className="list-disc pl-5">
                    {ful.profit.missing.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                  <CheckField label="Complete anyway (figures stored as incomplete)" name="allowIncomplete" />
                </div>
              ) : null}
              <CheckField label="Email the review request" name="sendEmail" defaultChecked />
            </ActionForm>
          ) : null}

          <ActionForm action={addNoteAction} submitLabel="Add update" success="Update added." variant="secondary">
            {hidden(order.id, order.number)}
            <TextAreaField label="Update or note" name="message" required maxLength={1000} />
            <CheckField label="Show on the customer's tracking page" name="customerVisible" />
            <CheckField label="Also email it (only for customer-visible updates)" name="sendEmail" />
          </ActionForm>

          <ActionForm action={deliveryMethodAction} submitLabel="Set delivery method" success="Delivery method saved." variant="secondary">
            {hidden(order.id, order.number)}
            <SelectField
              label="Delivery method"
              name="deliveryMethod"
              defaultValue={order.deliveryMethod}
              options={[
                { value: "undecided", label: "Undecided" },
                { value: "pickup", label: "Pickup" },
                { value: "delivery", label: "Local delivery" },
              ]}
            />
          </ActionForm>

          {open ? (
            <ActionForm action={cancelOrderAction} submitLabel="Cancel order" variant="destructive" success="Order cancelled.">
              {hidden(order.id, order.number)}
              <TextField label="Reason (required)" name="reason" required maxLength={500} />
              <CheckField label="Email the customer" name="sendEmail" defaultChecked />
              <p className="text-xs text-muted-foreground">Cancels every active item. Refunds are recorded per item afterwards; this system only records facts (no automatic refunds).</p>
            </ActionForm>
          ) : null}
        </div>
      </Section>

      {afterPayment ? (
        <Section title="Cancel or refund an item" internal>
          {active.length === 0 ? <p className="text-sm text-muted-foreground">No active items.</p> : null}
          {active.map((i) => (
            <ActionForm key={i.id} action={cancelItemAction} submitLabel="Cancel item" variant="outline" success="Item updated." className="grid items-end gap-2 sm:grid-cols-5">
              {hidden(order.id, order.number)}
              <input type="hidden" name="orderItemId" value={i.id} />
              <div className="text-sm sm:col-span-1">
                <div className="font-medium">{i.productName}</div>
                <div className="text-xs text-muted-foreground">
                  {ITEM_STATUS_LABEL[i.fulfillmentStatus as ItemFulfillmentStatus]} · {cad(i.lineTotalCents)}
                </div>
              </div>
              <TextField label="Reason" name="reason" required maxLength={500} className="sm:col-span-2" />
              <TextField label="Refund (CAD, optional)" name="refundAmount" inputMode="decimal" hint="Creates a negative refund adjustment" />
            </ActionForm>
          ))}
        </Section>
      ) : null}

      {ful ? (
        <Section title="Fulfillment" internal description="Per item: purchasing batch lines and warehouse units with their haul. A batch never decides an item's haul.">
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Purchasing</TableHead>
                  <TableHead>Warehouse units</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((i) => {
                  const lines = ful.batchLines.filter((b) => b.orderItemId === i.id);
                  const units = ful.units.filter((u) => u.orderItemId === i.id);
                  return (
                    <TableRow key={i.id}>
                      <TableCell>
                        <div className="font-medium">{i.productName}</div>
                        <div className="text-xs text-muted-foreground">
                          {[i.tierDisplayName, i.size, i.colour].filter(Boolean).join(" · ")} · qty {i.quantity}
                        </div>
                      </TableCell>
                      <TableCell>{ITEM_STATUS_LABEL[i.fulfillmentStatus as ItemFulfillmentStatus]}</TableCell>
                      <TableCell className="text-xs">
                        {lines.length === 0 ? <span className="text-muted-foreground">Not in a batch</span> : null}
                        {lines.map((b, n) => (
                          <div key={n}>
                            <Link href={`/admin/batches/${b.batchId}`} className="underline underline-offset-4">
                              {b.batchCode}
                            </Link>{" "}
                            · {b.supplierName ?? "-"} · x {b.quantity} · {b.status.replace(/_/g, " ")}
                          </div>
                        ))}
                      </TableCell>
                      <TableCell className="text-xs">
                        {units.length === 0 ? <span className="text-muted-foreground">None yet</span> : null}
                        {units.map((u) => (
                          <div key={u.unitIndex}>
                            Unit {u.unitIndex}: {u.unitStatus.replace(/_/g, " ")}
                            {u.weightG ? ` · ${u.weightG} g` : ""}
                            {u.haulId ? (
                              <>
                                {" · "}
                                <Link href={`/admin/hauls/${u.haulId}`} className="underline underline-offset-4">
                                  {u.haulCode}
                                </Link>{" "}
                                ({u.haulStatus})
                              </>
                            ) : null}
                          </div>
                        ))}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </Section>
      ) : null}

      {ful ? (
        <Section
          title="Profit: expected vs actual"
          internal
          description={
            ful.profit.frozen
              ? "Actual figures were frozen when the order was completed. Later batch or haul edits do not change them."
              : "Actual figures are computed live from recorded costs and frozen when the order is completed. Missing inputs are listed, never estimated."
          }
        >
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Line</TableHead>
                  <TableHead>Expected</TableHead>
                  <TableHead>Actual{ful.profit.frozen ? " (frozen)" : ""}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>Customer revenue</TableCell>
                  <TableCell>{cad(order.quotedTotalCents)}</TableCell>
                  <TableCell>{cad(ful.profit.figures?.revenueCents)}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Acquisition cost</TableCell>
                  <TableCell>{cad(active.reduce((s, i) => s + (i.estUnitAcquisitionCents ?? 0) * i.quantity, 0))}</TableCell>
                  <TableCell>{cad(ful.profit.figures?.acquisitionCents)}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>International freight</TableCell>
                  <TableCell>{cad(order.estFreightCostCents)}</TableCell>
                  <TableCell>{cad(ful.profit.figures?.freightCents)}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>Value-added services and other costs</TableCell>
                  <TableCell>-</TableCell>
                  <TableCell>{ful.profit.figures ? cad(ful.profit.figures.servicesCents + ful.profit.figures.otherCostsCents) : "-"}</TableCell>
                </TableRow>
                <TableRow className="font-medium">
                  <TableCell>Gross profit</TableCell>
                  <TableCell>{cad(order.expectedGrossProfitCents)}</TableCell>
                  <TableCell>{cad(ful.profit.figures?.grossProfitCents)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
          {ful.profit.incomplete ? (
            <div role="note" className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
              <p className="font-medium">Incomplete. Not recorded yet:</p>
              <ul className="list-disc pl-5">
                {ful.profit.missing.length === 0 ? <li>Details were not stored for this older completion.</li> : null}
                {ful.profit.missing.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-sm text-emerald-700 dark:text-emerald-400">All actual inputs are recorded.</p>
          )}
          {status === "completed" ? (
            <ActionForm action={reopenProfitAction} submitLabel="Re-open and recompute profit" variant="outline" success="Profit recomputed." className="flex flex-wrap items-end gap-2">
              {hidden(order.id, order.number)}
              <TextField label="Reason (audit log)" name="reason" required maxLength={500} />
            </ActionForm>
          ) : null}
        </Section>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Payments" internal>
          {data.payments.length === 0 ? <p className="text-sm text-muted-foreground">No payments recorded.</p> : null}
          <ul className="divide-y text-sm">
            {data.payments.map((p) => (
              <li key={p.id} className="flex justify-between gap-3 py-1.5">
                <span>
                  {dateTime(p.receivedAt)} · {p.method}
                  {p.reference ? ` · ${p.reference}` : ""}
                </span>
                <span className="font-medium">{cad(p.amountCents)}</span>
              </li>
            ))}
          </ul>
          {data.refunds.length > 0 ? (
            <ul className="divide-y text-sm">
              {data.refunds.map((r) => (
                <li key={r.id} className="flex justify-between gap-3 py-1.5">
                  <span>{r.reason}</span>
                  <span className="font-medium">{cad(r.amountCents)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </Section>

        <Section title="Quote revision history" internal>
          {data.quoteHistory.length === 0 ? <p className="text-sm text-muted-foreground">No quote has been confirmed yet.</p> : null}
          <ul className="space-y-2 text-sm">
            {data.quoteHistory.map((e) => {
              const d = e.data as { revision?: number; totalCents?: number; logisticsCents?: number; subtotalCents?: number; expiresAt?: string | null } | null;
              return (
                <li key={e.id} className="rounded-lg border p-2">
                  <div className="font-medium">
                    Revision {d?.revision} · {cad(d?.totalCents)}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {dateTime(e.createdAt)} · products {cad(d?.subtotalCents)} · logistics {cad(d?.logisticsCents)}
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Tracking link" internal>
          <OrderTokenPanel orderId={order.id} number={order.number} hasActive={hasActiveToken} hasEmail={!!order.contactEmail} recoverable={data.tokens.some((t) => !t.revokedAt && t.recoverable)} action={tokenActionAction} />
          <ul className="space-y-1 text-xs text-muted-foreground">
            {data.tokens.map((t) => (
              <li key={t.id}>
                Issued {dateTime(t.createdAt)} by {t.createdBy}
                {t.revokedAt ? ` · revoked ${dateTime(t.revokedAt)}` : " · active"}
                {t.lastUsedAt ? ` · last opened ${dateTime(t.lastUsedAt)}` : ""}
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Emails" internal>
          {data.emails.length === 0 ? <p className="text-sm text-muted-foreground">No emails sent yet.</p> : null}
          <ul className="divide-y text-sm">
            {data.emails.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span>
                  {e.template} · {dateTime(e.createdAt)}
                  {e.error ? <span className="block text-xs text-destructive">{e.error}</span> : null}
                </span>
                <span className="flex items-center gap-2">
                  <StatusChip value={e.status} />
                  {e.status === "failed" && e.template !== "tracking_link" ? (
                    <ActionForm action={retryEmailAction} submitLabel="Retry" variant="outline" success="Retried." className="flex items-center gap-2">
                      {hidden(order.id, order.number)}
                      <input type="hidden" name="emailLogId" value={e.id} />
                    </ActionForm>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
          <ActionForm action={resendEmailAction} submitLabel="Resend email" variant="outline" success="Email queued." className="flex flex-wrap items-end gap-2">
            {hidden(order.id, order.number)}
            <SelectField
              label="Template"
              name="template"
              options={[
                { value: "order_request_received", label: "Order request received" },
                { value: "quote_confirmed", label: "Quote confirmed" },
                { value: "payment_received", label: "Payment received" },
                { value: "order_ready", label: "Order ready" },
              ]}
            />
          </ActionForm>
          <p className="text-xs text-muted-foreground">Resent emails link to the Track Order page because tracking links are stored hashed. Regenerate the link above to send a working private link.</p>
        </Section>
      </div>

      <Section title="Timeline" internal>
        <ol className="space-y-2 text-sm">
          {data.events.map((e) => (
            <li key={e.id} className="flex flex-wrap gap-x-3">
              <span className="w-40 shrink-0 text-xs text-muted-foreground">{dateTime(e.createdAt)}</span>
              <span>
                <span className="text-xs uppercase text-muted-foreground">{e.type.replace(/_/g, " ")}</span> {e.message}
                {e.customerVisible ? <span className="ml-2 rounded bg-muted px-1 text-xs">customer sees this</span> : null}
              </span>
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}

export default function OrderPage({ params }: PageProps<"/admin/orders/[number]">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <OrderDetail params={params} />
    </Suspense>
  );
}
