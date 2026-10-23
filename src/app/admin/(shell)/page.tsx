import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { getCustomRequestDashboardCounts } from "@/server/services/custom-requests-admin";
import { getFulfillmentDashboardCounts } from "@/server/services/fulfillment-queries";
import { getOrderDashboardCounts } from "@/server/services/orders-admin-queries";
import { getReviewDashboardCount } from "@/server/services/reviews-admin";

export const metadata: Metadata = { title: "Dashboard", robots: { index: false, follow: false } };

// "What needs attention today?" (docs/ADMIN.md). Every count is a real query; cards for areas that have
// not shipped yet are added with those features.
async function Dashboard() {
  const admin = await requireAdminPage();
  const [c, requests, pendingReviews, f] = await Promise.all([getOrderDashboardCounts(), getCustomRequestDashboardCounts(), getReviewDashboardCount(), getFulfillmentDashboardCounts()]);
  const days = (n: number | null) => (n === null ? undefined : `Oldest ${n} day${n === 1 ? "" : "s"}`);
  const cards: { label: string; value: number; href: string; hint?: string }[] = [
    { label: "New order requests awaiting quote", value: c.awaitingQuote, href: "/admin/orders?tab=request_submitted" },
    { label: "Quotes accepted, awaiting payment", value: c.awaitingPayment, href: "/admin/orders?tab=awaiting_payment" },
    { label: "Quotes expiring within 48 hours", value: c.expiring48h, href: "/admin/orders?expiring=1" },
    { label: "Expired quotes", value: c.expired, href: "/admin/orders?expired=1" },
    { label: "Paid items not yet in a purchasing batch", value: f.unbatchedItems, href: "/admin/batches", hint: f.unbatchedItems > 0 ? days(f.unbatchedOldestDays) : undefined },
    { label: "Open purchasing batches", value: f.openBatches, href: "/admin/batches", hint: f.openBatches > 0 && f.openBatchAgeDays !== null ? `Oldest ${f.openBatchAgeDays} days old (7 to 14 day rhythm)` : undefined },
    { label: "Supplier orders missing actual cost or domestic freight", value: f.supplierOrdersMissingCosts, href: "/admin/batches" },
    { label: "Warehouse units with quality issues", value: f.qcIssues, href: "/admin/warehouse" },
    { label: "Items waiting for consolidation", value: f.consolidationItems, href: "/admin/warehouse", hint: f.consolidationWeightG > 0 ? `${f.consolidationWeightG} g ready (${(f.consolidationWeightG / 1000).toFixed(2)} kg)` : undefined },
    { label: "Hauls shipped with no arrival after 21 days", value: f.staleHauls, href: "/admin/hauls" },
    { label: "Orders ready for pickup or delivery", value: c.ready, href: "/admin/orders?tab=ready" },
    { label: "New custom requests", value: requests.newCount, href: "/admin/custom-requests?status=new" },
    { label: "Custom requests needing more info", value: requests.needMoreInfo, href: "/admin/custom-requests?status=need_more_info" },
    { label: "Reviews pending approval", value: pendingReviews, href: "/admin/reviews?status=pending" },
    { label: "Failed emails", value: c.failedEmails, href: "/admin/orders?emailFailed=1", hint: "Open the order to retry" },
  ];
  return (
    <>
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      <p className="mt-1 text-sm text-muted-foreground">Signed in as {admin.email}</p>
      <h2 className="mt-6 text-base font-semibold">What needs attention today</h2>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <li key={card.label}>
            <Link href={card.href} className="block rounded-xl border p-4 hover:bg-muted/50">
              <span className={`text-3xl font-semibold ${card.value > 0 ? "" : "text-muted-foreground"}`}>{card.value}</span>
              <span className="mt-1 block text-sm">{card.label}</span>
              {card.hint ? <span className="block text-xs text-muted-foreground">{card.hint}</span> : null}
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

export default function AdminDashboardPage() {
  return (
    <Suspense fallback={null}>
      <Dashboard />
    </Suspense>
  );
}
