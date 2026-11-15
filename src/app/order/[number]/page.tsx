import type { LucideIcon } from "lucide-react";
import { Banknote, Clock, MapPin, Package, ReceiptText, Truck } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AcceptQuote, TrackingViewed } from "@/components/store/accept-quote";
import { formatMoney } from "@/components/store/format";
import { formatUtc, safeCarrierUrl } from "@/components/store/order-format";
import { ReviewForm } from "@/components/store/review-form";
import { Badge } from "@/components/ui/badge";
import { LIMITS, OrderNumber, OrderToken } from "@/contracts/inputs";
import { publicImageUrl } from "@/lib/client/images";
import { cn } from "@/lib/utils";
import { getOrderPage } from "@/server/services/public-orders";

export const metadata: Metadata = { title: "Your order", robots: { index: false, follow: false } };

// The order and token are only known per request. `instant = false` lets the route block on the lookup (no streamed
// Suspense boundary) so a wrong token can return a real 404 instead of a streamed 200.
export const instant = false;

const BATCH_COPY = "Standard orders are consolidated into regular China purchasing batches, typically every 7–14 days, to help keep shipping costs lower.";
const CONTACT_COPY = "Questions? Reply to any of our emails or message us on your preferred channel.";

/** Heading with a decorative icon in a soft circle; the icon is hidden so the heading's accessible name is unchanged. */
function SectionTitle({ id, icon: Icon, children, className }: { id: string; icon: LucideIcon; children: ReactNode; className?: string }) {
  return (
    <h2 id={id} className={cn("flex items-center gap-2.5 text-lg font-semibold tracking-tight", className)}>
      <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground">
        <Icon className="size-4" />
      </span>
      {children}
    </h2>
  );
}

const card = "rounded-lg border border-border bg-card p-5 sm:p-6";

export default async function Page({ params, searchParams }: PageProps<"/order/[number]">) {
  const [{ number }, query] = await Promise.all([params, searchParams]);
  const orderNumber = OrderNumber.safeParse(number);
  const rawToken = Array.isArray(query.t) ? query.t[0] : query.t;
  const token = OrderToken.safeParse(rawToken);
  if (!orderNumber.success || !token.success) notFound();

  const page = await getOrderPage(orderNumber.data, token.data);
  if (!page) notFound();
  const { order, payment, pickupDeliveryNote } = page;
  const t = order.totals;
  const lastEvent = order.events.length - 1;

  return (
    <article className="max-w-3xl pb-8">
      <TrackingViewed />
      <header className={card}>
        <p className="text-sm text-muted-foreground">Order {order.number}</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">{order.displayLabel}</h1>
        {order.progressLines.length > 0 ? (
          <ul className="mt-4 space-y-1.5 border-t border-border pt-4 text-muted-foreground">
            {order.progressLines.map((l) => (
              <li key={l} className="flex gap-2.5">
                <span aria-hidden className="mt-2.5 size-1.5 shrink-0 rounded-full bg-brand" />
                <span>{l}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </header>

      {order.status === "quote_expired" ? (
        <section aria-labelledby="expired-heading" className={cn(card, "mt-6")}>
          <SectionTitle id="expired-heading" icon={Clock} className="text-base">
            This quote has expired
          </SectionTitle>
          <p className="mt-2 text-sm text-muted-foreground">
            Quotes are valid for a limited time. Reply to any of our emails or message us on your preferred channel and we&apos;ll prepare a new one.
          </p>
        </section>
      ) : null}

      {order.quote?.canAccept ? (
        <section aria-labelledby="quote-heading" className={cn(card, "mt-6 space-y-4 border-brand/40")}>
          <SectionTitle id="quote-heading" icon={ReceiptText}>
            Your quote is ready
          </SectionTitle>
          <div>
            <p className="text-sm text-muted-foreground">Quote total</p>
            <p className="mt-0.5 text-3xl font-semibold tracking-tight tabular-nums">{formatMoney(t.totalCents)}</p>
            {order.quote.expiresAt ? (
              <p className="mt-1 text-sm text-muted-foreground">
                Valid until <time dateTime={order.quote.expiresAt}>{formatUtc(order.quote.expiresAt)}</time>
              </p>
            ) : null}
          </div>
          <AcceptQuote orderNumber={order.number} revision={order.quote.revision} />
          <p className="border-t border-border pt-4 text-sm text-muted-foreground">{CONTACT_COPY}</p>
        </section>
      ) : null}

      {payment ? (
        <section aria-labelledby="pay-heading" className={cn(card, "mt-6 space-y-3")}>
          <SectionTitle id="pay-heading" icon={Banknote}>
            Payment instructions
          </SectionTitle>
          <p className="whitespace-pre-line">{payment.instructions}</p>
          {payment.etransferEmail ? (
            <p className="rounded-md bg-muted px-3 py-2">
              Interac e-Transfer to: <span className="font-medium break-all">{payment.etransferEmail}</span>
            </p>
          ) : null}
          <p className="text-sm text-muted-foreground">
            Include your order number ({order.number}) in the message. We&apos;ll confirm on this page once it&apos;s received.
          </p>
        </section>
      ) : null}

      {pickupDeliveryNote ? (
        <section aria-labelledby="pickup-heading" className={cn(card, "mt-6")}>
          <SectionTitle id="pickup-heading" icon={MapPin}>
            Pickup and delivery
          </SectionTitle>
          <p className="mt-2">{pickupDeliveryNote}</p>
        </section>
      ) : null}

      <section aria-labelledby="items-heading" className="mt-10">
        <SectionTitle id="items-heading" icon={Package} className="text-xl">
          Items
        </SectionTitle>
        <ul className="mt-4 divide-y divide-border border-y border-border">
          {order.items.map((i) => (
            <li key={i.id} className="flex gap-4 py-4">
              {i.imageKey ? (
                // eslint-disable-next-line @next/next/no-img-element -- pre-generated asset widths, decorative thumbnail
                <img src={publicImageUrl(i.imageKey, 400)} alt="" width={64} height={80} loading="lazy" className="h-20 w-16 shrink-0 rounded-md bg-muted object-cover" />
              ) : null}
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="font-medium leading-snug">{i.productName}</p>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      {[i.tierDisplayName, i.size, i.colour].filter(Boolean).join(" · ")} · Qty {i.quantity}
                    </p>
                  </div>
                  <div className="shrink-0 text-right text-sm">
                    <p className="font-medium tabular-nums">{formatMoney(i.lineTotalCents)}</p>
                    {i.quantity > 1 ? <p className="text-muted-foreground tabular-nums">{formatMoney(i.unitPriceCents)} each</p> : null}
                  </div>
                </div>
                <p className="mt-2 text-sm">
                  <span className="sr-only">Status: </span>
                  <Badge variant="secondary" className="h-auto min-h-6 whitespace-normal px-2.5">
                    {i.fulfillmentLabel}
                  </Badge>
                </p>
                {i.canReview ? (
                  <ReviewForm
                    orderNumber={order.number}
                    orderItemId={i.id}
                    productName={i.productName}
                    limits={{ textMax: LIMITS.reviewTextMax, images: LIMITS.imagesPerSubmissionMax, imageBytes: LIMITS.imageBytesMax }}
                  />
                ) : null}
              </div>
            </li>
          ))}
        </ul>

        <dl className="mt-6 space-y-2 text-sm sm:ml-auto sm:max-w-sm">
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-muted-foreground">Product subtotal</dt>
            <dd className="tabular-nums">{formatMoney(t.subtotalCents)}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-muted-foreground">{t.isEstimate ? "Estimated logistics" : "Logistics"}</dt>
            <dd className="tabular-nums">{formatMoney(t.logisticsCents)}</dd>
          </div>
          {order.adjustments.map((a, idx) => (
            <div key={idx} className="flex items-baseline justify-between gap-4">
              <dt className="text-muted-foreground">{a.reason}</dt>
              <dd className="tabular-nums">{formatMoney(a.amountCents)}</dd>
            </div>
          ))}
          <div className="flex items-baseline justify-between gap-4 border-t border-border pt-3">
            <dt className="text-base font-semibold">{t.isEstimate ? "Estimated total" : "Total"}</dt>
            <dd className="text-xl font-semibold tracking-tight tabular-nums">{formatMoney(t.totalCents)}</dd>
          </div>
        </dl>
        {t.isEstimate ? (
          <p className="mt-3 text-sm text-muted-foreground sm:ml-auto sm:max-w-sm">
            Pricing and availability are confirmed before payment. These figures are estimates until your quote is confirmed.
          </p>
        ) : null}
      </section>

      {order.shipments.length > 0 ? (
        <section aria-labelledby="ship-heading" className="mt-10">
          <SectionTitle id="ship-heading" icon={Truck} className="text-xl">
            Shipment tracking
          </SectionTitle>
          <ul className="mt-4 space-y-2">
            {order.shipments.map((s) => {
              const url = safeCarrierUrl(s.carrierTrackingUrl);
              return (
                <li key={s.trackingNumber} className="text-sm tabular-nums">
                  {url ? (
                    <a href={url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
                      {s.trackingNumber}
                    </a>
                  ) : (
                    s.trackingNumber
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="timeline-heading" className="mt-10">
        <SectionTitle id="timeline-heading" icon={Clock} className="text-xl">
          Timeline
        </SectionTitle>
        {order.events.length > 0 ? (
          <ol className="stagger mt-5">
            {order.events.map((e, idx) => {
              const latest = idx === lastEvent;
              return (
                <li key={idx} className="animate-enter relative pb-6 pl-8 last:pb-0">
                  {/* Connector line to the next entry, then the dot marker sitting on it. */}
                  {!latest ? <span aria-hidden className="absolute top-4 bottom-0 left-[7px] w-px bg-border" /> : null}
                  <span
                    aria-hidden
                    className={cn("absolute top-1 left-0 size-[15px] rounded-full border-2", latest ? "border-brand bg-brand" : "border-border bg-background")}
                  />
                  <p className={latest ? "font-medium text-foreground" : "text-muted-foreground"}>{e.message}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    <time dateTime={e.at}>{formatUtc(e.at)}</time>
                  </p>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="mt-3 text-muted-foreground">No updates yet.</p>
        )}
      </section>

      <p className="mt-10 max-w-prose text-sm text-muted-foreground">{BATCH_COPY}</p>
      {!order.quote?.canAccept ? <p className="mt-2 text-sm text-muted-foreground">{CONTACT_COPY}</p> : null}
    </article>
  );
}
