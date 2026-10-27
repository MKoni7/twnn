import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { InternalBadge, Section, StatusChip } from "@/components/admin/fields";
import { cad } from "@/components/admin/format";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ORDER_STATUS_LABEL } from "@/domain/orders/status-machine";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { publicEnv } from "@/lib/client/public-env";
import { getAnalyticsReport } from "@/server/services/analytics-admin";

export const metadata: Metadata = { title: "Analytics", robots: { index: false, follow: false } };

/**
 * PostHog web app URL derived from the configured ingest host (https://us.i.posthog.com -> https://us.posthog.com).
 * A relative proxy path (e.g. /ingest) or a non-PostHog host gives no reliable app URL, so the link is omitted.
 */
function posthogAppUrl(host: string | undefined): string | null {
  if (!host) return null;
  try {
    const u = new URL(host);
    if (u.protocol !== "https:" || !(u.hostname === "posthog.com" || u.hostname.endsWith(".posthog.com"))) return null;
    return `https://${u.hostname.replace(/\.i\.posthog\.com$/, ".posthog.com")}`;
  } catch {
    return null;
  }
}

const pct = (part: number, whole: number) => (whole > 0 ? `${((part * 100) / whole).toFixed(1)}%` : "-");
const avg = (sum: number, n: number) => (n > 0 ? cad(Math.round(sum / n)) : "-");

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border p-4 text-center text-sm text-muted-foreground">{children}</p>;
}

function Num({ children }: { children: ReactNode }) {
  return <TableCell className="text-right tabular-nums">{children}</TableCell>;
}

function NumHead({ children }: { children: ReactNode }) {
  return <TableHead className="text-right">{children}</TableHead>;
}

async function Analytics() {
  await requireAdminPage();
  const r = await getAnalyticsReport();
  const posthog = posthogAppUrl(publicEnv.posthogHost);
  const totalOrders = r.byStatus.reduce((s, x) => s + x.count, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Analytics</h1>
        <InternalBadge />
      </div>
      <p className="text-sm text-muted-foreground">
        Business reports read directly from the order records. Money is in CAD. Months are UTC calendar months of the payment date. Profit uses the figures stored on each order, so changing settings later never rewrites history.
      </p>

      <Section title="Orders by status" internal>
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableCaption className="sr-only">Number of orders in each status</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>Status</TableHead>
                <NumHead>Orders</NumHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.byStatus.map((s) => (
                <TableRow key={s.status}>
                  <TableCell>
                    <Link href={`/admin/orders?tab=${s.status}`} className="underline-offset-4 hover:underline">
                      <StatusChip value={s.status} label={ORDER_STATUS_LABEL[s.status]} />
                    </Link>
                  </TableCell>
                  <Num>{s.count}</Num>
                </TableRow>
              ))}
              <TableRow>
                <TableCell className="font-medium">All orders</TableCell>
                <Num>{totalOrders}</Num>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      </Section>

      <Section title="Conversion: request to paid" internal description="Of the orders submitted in the window, how many have reached paid. Orders still in progress count as not paid yet, so a short window reads low.">
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableCaption className="sr-only">Orders submitted and orders that reached paid, by window</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>Window (by submission date)</TableHead>
                <NumHead>Submitted</NumHead>
                <NumHead>Reached paid</NumHead>
                <NumHead>Conversion</NumHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.conversion.map((c) => (
                <TableRow key={c.label}>
                  <TableCell>{c.label}</TableCell>
                  <Num>{c.submitted}</Num>
                  <Num>{c.paid}</Num>
                  <Num>{pct(c.paid, c.submitted)}</Num>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Section>

      <Section title="Revenue by month" internal description="Paid orders only (statuses paid, ready and completed), by month of payment: the order total frozen at payment, less refunds recorded after payment. Cancelled orders are not counted.">
        {r.revenue.length === 0 ? (
          <Empty>No paid orders yet.</Empty>
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <Table>
              <TableCaption className="sr-only">Paid order revenue by month, CAD</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Month</TableHead>
                  <NumHead>Paid orders</NumHead>
                  <NumHead>Order totals</NumHead>
                  <NumHead>Refunds</NumHead>
                  <NumHead>Net revenue</NumHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.revenue.map((m) => (
                  <TableRow key={m.month}>
                    <TableCell>{m.month}</TableCell>
                    <Num>{m.orders}</Num>
                    <Num>{cad(m.grossCents)}</Num>
                    <Num>{cad(m.refundsCents)}</Num>
                    <Num>{cad(m.netCents)}</Num>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>

      <Section
        title="Expected vs actual profit by month"
        internal
        description="Expected gross profit is the snapshot taken at quote, for every paid order. Actual gross profit is frozen at completion, so it exists only for completed orders; the comparison columns cover exactly those orders. Actual figures may have been frozen with inputs still missing (see the order page)."
      >
        {r.profit.length === 0 ? (
          <Empty>No paid orders yet.</Empty>
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <Table>
              <TableCaption className="sr-only">Expected and actual gross profit by month of payment, CAD</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Month</TableHead>
                  <NumHead>Paid orders</NumHead>
                  <NumHead>Expected profit (all paid)</NumHead>
                  <NumHead>Completed with actuals</NumHead>
                  <NumHead>Expected (those orders)</NumHead>
                  <NumHead>Actual (those orders)</NumHead>
                  <NumHead>Actual minus expected</NumHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.profit.map((m) => (
                  <TableRow key={m.month}>
                    <TableCell>{m.month}</TableCell>
                    <Num>{m.orders}</Num>
                    <Num>{m.expectedOrders > 0 ? cad(m.expectedCents) : "-"}</Num>
                    <Num>{m.comparedOrders}</Num>
                    <Num>{m.comparedOrders > 0 ? cad(m.comparedExpectedCents) : "-"}</Num>
                    <Num>{m.comparedOrders > 0 ? cad(m.comparedActualCents) : "-"}</Num>
                    <Num>{m.comparedOrders > 0 ? cad(m.varianceCents) : "-"}</Num>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>

      <Section
        title="Logistics margin"
        internal
        description="Logistics charged to the customer minus freight cost. Expected uses the estimated allocated freight stored at quote; actual uses the allocated international freight frozen at completion (value-added services are not included)."
      >
        {r.logistics.expectedOrders === 0 ? (
          <Empty>No paid orders with a logistics margin yet.</Empty>
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <Table>
              <TableCaption className="sr-only">Average logistics margin per paid order, expected and actual, CAD</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Basis</TableHead>
                  <NumHead>Orders</NumHead>
                  <NumHead>Logistics charged</NumHead>
                  <NumHead>Total margin</NumHead>
                  <NumHead>Average margin per order</NumHead>
                  <NumHead>Margin of charged</NumHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>Expected (all paid orders)</TableCell>
                  <Num>{r.logistics.expectedOrders}</Num>
                  <Num>{cad(r.logistics.chargedCents)}</Num>
                  <Num>{cad(r.logistics.expectedMarginCents)}</Num>
                  <Num>{avg(r.logistics.expectedMarginCents, r.logistics.expectedOrders)}</Num>
                  <Num>{pct(r.logistics.expectedMarginCents, r.logistics.chargedCents)}</Num>
                </TableRow>
                <TableRow>
                  <TableCell>Actual (completed orders)</TableCell>
                  <Num>{r.logistics.actualOrders}</Num>
                  <Num>{r.logistics.actualOrders > 0 ? cad(r.logistics.actualChargedCents) : "-"}</Num>
                  <Num>{r.logistics.actualOrders > 0 ? cad(r.logistics.actualMarginCents) : "-"}</Num>
                  <Num>{avg(r.logistics.actualMarginCents, r.logistics.actualOrders)}</Num>
                  <Num>{pct(r.logistics.actualMarginCents, r.logistics.actualChargedCents)}</Num>
                </TableRow>
              </TableBody>
            </Table>
          </div>
        )}
      </Section>

      <Section title="Top products" internal description="By units on paid orders (paid, ready and completed), excluding cancelled and refunded lines. Revenue is the product line totals only, without logistics or adjustments.">
        {r.topProducts.length === 0 ? (
          <Empty>No products sold yet.</Empty>
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <Table>
              <TableCaption className="sr-only">Top products by units sold</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <NumHead>Units</NumHead>
                  <NumHead>Orders</NumHead>
                  <NumHead>Line revenue</NumHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {r.topProducts.map((p) => (
                  <TableRow key={p.productId}>
                    <TableCell>
                      <Link href={`/admin/products/${p.productId}`} className="underline-offset-4 hover:underline">
                        {p.name}
                      </Link>
                    </TableCell>
                    <Num>{p.units}</Num>
                    <Num>{p.orders}</Num>
                    <Num>{cad(p.lineRevenueCents)}</Num>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>

      <Section title="Traffic and funnel">
        {posthog ? (
          <p className="text-sm">
            Visitor traffic and the storefront funnel live in PostHog:{" "}
            <a href={posthog} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
              Open PostHog
            </a>
            . These reports above are order records only.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Visitor traffic and the storefront funnel are in PostHog. No PostHog link is configured for this environment.</p>
        )}
      </Section>
    </div>
  );
}

export default function AdminAnalyticsPage() {
  return (
    <Suspense fallback={null}>
      <Analytics />
    </Suspense>
  );
}
