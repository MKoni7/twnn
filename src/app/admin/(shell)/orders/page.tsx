import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { cad, dateTime } from "@/components/admin/format";
import { InternalBadge, StatusChip } from "@/components/admin/fields";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ORDER_STATUS_LABEL } from "@/domain/orders/status-machine";
import type { OrderStatus } from "@/contracts/enums";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { listOrders } from "@/server/services/orders-admin-queries";

export const metadata: Metadata = { title: "Orders", robots: { index: false, follow: false } };

const TABS: { tab: string; label: string }[] = [
  { tab: "all", label: "All" },
  { tab: "request_submitted", label: "Requests" },
  { tab: "quote_confirmed", label: "Quote sent" },
  { tab: "awaiting_payment", label: "Awaiting payment" },
  { tab: "paid", label: "Paid" },
  { tab: "in_fulfillment", label: "In fulfillment" },
  { tab: "ready", label: "Ready" },
  { tab: "completed", label: "Completed" },
  { tab: "quote_expired", label: "Expired" },
  { tab: "cancelled", label: "Cancelled" },
];

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function Orders({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const data = await listOrders(Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, first(v)])));
  const { query } = data;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));

  const href = (overrides: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const base: Record<string, string | undefined> = {
      tab: query.tab === "all" ? undefined : query.tab,
      q: query.q,
      shipping: query.shipping,
      urgent: query.urgent,
      expiring: query.expiring,
      expired: query.expired,
      emailFailed: query.emailFailed,
      ...overrides,
    };
    for (const [k, v] of Object.entries(base)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `/admin/orders?${s}` : "/admin/orders";
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Orders</h1>
        <InternalBadge />
      </div>

      <nav aria-label="Order status" className="flex flex-wrap gap-1.5">
        {TABS.map((t) => (
          <Link
            key={t.tab}
            href={href({ tab: t.tab === "all" ? undefined : t.tab, page: undefined })}
            aria-current={query.tab === t.tab ? "page" : undefined}
            className={`rounded-full border px-3 py-1 text-sm ${query.tab === t.tab ? "bg-foreground text-background" : "hover:bg-muted"}`}
          >
            {t.label} <span className="text-xs opacity-70">{data.counts[t.tab] ?? 0}</span>
          </Link>
        ))}
      </nav>

      <form method="get" className="flex flex-wrap items-center gap-2 rounded-xl border p-3">
        {query.tab !== "all" ? <input type="hidden" name="tab" value={query.tab} /> : null}
        <input name="q" defaultValue={query.q} placeholder="Order #, customer name, email or phone" aria-label="Search orders" className="min-w-60 flex-1 rounded-lg border bg-background px-2.5 py-1.5 text-sm" />
        <select name="shipping" defaultValue={query.shipping ?? ""} aria-label="Shipping class" className="rounded-lg border bg-background px-2 py-1.5 text-sm">
          <option value="">Any shipping</option>
          <option value="standard">Standard</option>
          <option value="priority">Priority</option>
        </select>
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" name="urgent" value="1" defaultChecked={!!query.urgent} /> Urgent
        </label>
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" name="expiring" value="1" defaultChecked={!!query.expiring} /> Expiring &lt; 48 h
        </label>
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" name="expired" value="1" defaultChecked={!!query.expired} /> Expired
        </label>
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" name="emailFailed" value="1" defaultChecked={!!query.emailFailed} /> Failed email
        </label>
        <Button type="submit" size="sm" variant="outline">
          Filter
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Order</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Items</TableHead>
              <TableHead>Total</TableHead>
              <TableHead>Shipping</TableHead>
              <TableHead>Placed</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                  No orders match.
                </TableCell>
              </TableRow>
            ) : null}
            {data.rows.map((o) => (
              <TableRow key={o.id}>
                <TableCell>
                  <Link href={`/admin/orders/${o.number}`} className="font-medium underline-offset-4 hover:underline">
                    #{o.number}
                  </Link>
                  {o.urgent ? <span className="ml-2 rounded bg-red-500/10 px-1.5 py-0.5 text-xs text-red-700 dark:text-red-400">Urgent</span> : null}
                  {o.emailFailed ? <span className="ml-2 rounded bg-red-500/10 px-1.5 py-0.5 text-xs text-red-700 dark:text-red-400">Email failed</span> : null}
                </TableCell>
                <TableCell>
                  {o.firstName} {o.lastName}
                </TableCell>
                <TableCell>
                  <StatusChip value={o.status} label={ORDER_STATUS_LABEL[o.status as OrderStatus]} />
                  {o.status === "quote_confirmed" && o.quoteExpiresAt ? <div className="text-xs text-muted-foreground">expires {dateTime(o.quoteExpiresAt)}</div> : null}
                </TableCell>
                <TableCell>{o.itemCount}</TableCell>
                <TableCell>
                  {cad(o.totalCents)}
                  {o.isEstimate ? <span className="ml-1 text-xs text-muted-foreground">est.</span> : null}
                </TableCell>
                <TableCell>{o.shippingClass}</TableCell>
                <TableCell>{dateTime(o.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {pages > 1 ? (
        <nav aria-label="Pagination" className="flex items-center gap-3 text-sm">
          {query.page > 1 ? <Link href={href({ page: String(query.page - 1) })}>Previous</Link> : null}
          <span>
            Page {query.page} of {pages} ({data.total} orders)
          </span>
          {query.page < pages ? <Link href={href({ page: String(query.page + 1) })}>Next</Link> : null}
        </nav>
      ) : (
        <p className="text-sm text-muted-foreground">{data.total} orders</p>
      )}
    </div>
  );
}

export default function OrdersPage({ searchParams }: PageProps<"/admin/orders">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <Orders searchParams={searchParams} />
    </Suspense>
  );
}
