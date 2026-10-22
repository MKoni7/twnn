import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AcceptQuote, TrackingViewed } from "@/components/store/accept-quote";
import { formatMoney } from "@/components/store/format";
import { formatUtc, safeCarrierUrl } from "@/components/store/order-format";
import { ReviewForm } from "@/components/store/review-form";
import { LIMITS, OrderNumber, OrderToken } from "@/contracts/inputs";
import { publicImageUrl } from "@/lib/client/images";
import { getOrderPage } from "@/server/services/public-orders";

export const metadata: Metadata = { title: "Your order", robots: { index: false, follow: false } };

// The order and token are only known per request. `instant = false` lets the route block on the lookup (no streamed
// Suspense boundary) so a wrong token can return a real 404 instead of a streamed 200.
export const instant = false;

const BATCH_COPY = "Standard orders are consolidated into regular China purchasing batches, typically every 7–14 days, to help keep shipping costs lower.";
const CONTACT_COPY = "Questions? Reply to any of our emails or message us on your preferred channel.";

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

  return (
    <article className="max-w-3xl pb-8">
      <TrackingViewed />
      <p className="text-sm text-muted-foreground">Order {order.number}</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">{order.displayLabel}</h1>
      {order.progressLines.length > 0 ? (
        <ul className="mt-3 space-y-1 text-muted-foreground">
          {order.progressLines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      ) : null}

      {order.status === "quote_expired" ? (
        <section aria-labelledby="expired-heading" className="mt-8 rounded-lg border border-border p-5">
          <h2 id="expired-heading" className="font-semibold">
            This quote has expired
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Quotes are valid for a limited time. Reply to any of our emails or message us on your preferred channel and we&apos;ll prepare a new one.
          </p>
        </section>
      ) : null}

      {order.quote?.canAccept ? (
        <section aria-labelledby="quote-heading" className="mt-8 space-y-3 rounded-lg border border-border p-5">
          <h2 id="quote-heading" className="text-lg font-semibold tracking-tight">
            Your quote is ready
          </h2>
          <p className="text-sm text-muted-foreground">
            Quote total <span className="font-medium text-foreground">{formatMoney(t.totalCents)}</span>
            {order.quote.expiresAt ? (
              <>
                {" "}
                · valid until <time dateTime={order.quote.expiresAt}>{formatUtc(order.quote.expiresAt)}</time>
              </>
            ) : null}
          </p>
          <AcceptQuote orderNumber={order.number} revision={order.quote.revision} />
          <p className="text-sm text-muted-foreground">{CONTACT_COPY}</p>
        </section>
      ) : null}

      {payment ? (
        <section aria-labelledby="pay-heading" className="mt-8 space-y-2 rounded-lg border border-border p-5">
          <h2 id="pay-heading" className="text-lg font-semibold tracking-tight">
            Payment instructions
          </h2>
          <p className="whitespace-pre-line">{payment.instructions}</p>
          {payment.etransferEmail ? (
            <p>
              Interac e-Transfer to: <span className="font-medium">{payment.etransferEmail}</span>
            </p>
          ) : null}
          <p className="text-sm text-muted-foreground">
            Include your order number ({order.number}) in the message. We&apos;ll confirm on this page once it&apos;s received.
          </p>
        </section>
      ) : null}

      {pickupDeliveryNote ? (
        <section aria-labelledby="pickup-heading" className="mt-8 rounded-lg border border-border p-5">
          <h2 id="pickup-heading" className="text-lg font-semibold tracking-tight">
            Pickup and delivery
          </h2>
          <p className="mt-1">{pickupDeliveryNote}</p>
        </section>
      ) : null}

      <section aria-labelledby="items-heading" className="mt-10">
        <h2 id="items-heading" className="text-xl font-semibold tracking-tight">
          Items
        </h2>
        <ul className="mt-3 divide-y divide-border border-y border-border">
          {order.items.map((i) => (
            <li key={i.id} className="flex gap-4 py-4">
              {i.imageKey ? (
                // eslint-disable-next-line @next/next/no-img-element -- pre-generated asset widths, decorative thumbnail
                <img src={publicImageUrl(i.imageKey, 400)} alt="" width={64} height={80} loading="lazy" className="h-20 w-16 shrink-0 rounded-md bg-muted object-cover" />
              ) : null}
              <div className="min-w-0 flex-1">
                <p className="font-medium">{i.productName}</p>
                <p className="text-sm text-muted-foreground">
                  {[i.tierDisplayName, i.size, i.colour].filter(Boolean).join(" · ")} · Qty {i.quantity}
                </p>
                <p className="mt-1 text-sm">Status: {i.fulfillmentLabel}</p>
                {i.canReview ? (
                  <ReviewForm
                    orderNumber={order.number}
                    orderItemId={i.id}
                    productName={i.productName}
                    limits={{ textMax: LIMITS.reviewTextMax, images: LIMITS.imagesPerSubmissionMax, imageBytes: LIMITS.imageBytesMax }}
                  />
                ) : null}
              </div>
              <div className="text-right text-sm">
                <p className="font-medium">{formatMoney(i.lineTotalCents)}</p>
                {i.quantity > 1 ? <p className="text-muted-foreground">{formatMoney(i.unitPriceCents)} each</p> : null}
              </div>
            </li>
          ))}
        </ul>

        <dl className="mt-6 max-w-sm space-y-2 text-sm sm:ml-auto">
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Product subtotal</dt>
            <dd>{formatMoney(t.subtotalCents)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">{t.isEstimate ? "Estimated logistics" : "Logistics"}</dt>
            <dd>{formatMoney(t.logisticsCents)}</dd>
          </div>
          {order.adjustments.map((a, idx) => (
            <div key={idx} className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{a.reason}</dt>
              <dd>{formatMoney(a.amountCents)}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-4 border-t border-border pt-2 text-base font-semibold">
            <dt>{t.isEstimate ? "Estimated total" : "Total"}</dt>
            <dd>{formatMoney(t.totalCents)}</dd>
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
          <h2 id="ship-heading" className="text-xl font-semibold tracking-tight">
            Shipment tracking
          </h2>
          <ul className="mt-3 space-y-1">
            {order.shipments.map((s) => {
              const url = safeCarrierUrl(s.carrierTrackingUrl);
              return (
                <li key={s.trackingNumber}>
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
        <h2 id="timeline-heading" className="text-xl font-semibold tracking-tight">
          Timeline
        </h2>
        {order.events.length > 0 ? (
          <ol className="mt-3 space-y-3 border-l border-border pl-4">
            {order.events.map((e, idx) => (
              <li key={idx}>
                <p>{e.message}</p>
                <p className="text-xs text-muted-foreground">
                  <time dateTime={e.at}>{formatUtc(e.at)}</time>
                </p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-3 text-muted-foreground">No updates yet.</p>
        )}
      </section>

      <p className="mt-10 text-sm text-muted-foreground">{BATCH_COPY}</p>
      {!order.quote?.canAccept ? <p className="mt-2 text-sm text-muted-foreground">{CONTACT_COPY}</p> : null}
    </article>
  );
}
