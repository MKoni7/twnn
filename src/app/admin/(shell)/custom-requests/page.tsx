import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BUDGET_LABEL, REQUEST_STATUS_LABEL } from "@/components/admin/crm-labels";
import { InternalBadge, StatusChip } from "@/components/admin/fields";
import { dateTime } from "@/components/admin/format";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CUSTOM_REQUEST_STATUS, type BudgetBucket, type CustomRequestStatus } from "@/contracts/enums";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { listCustomRequests } from "@/server/services/custom-requests-admin";

export const metadata: Metadata = { title: "Custom requests", robots: { index: false, follow: false } };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function CustomRequests({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const data = await listCustomRequests(Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, first(v)])));
  const { query } = data;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const href = (overrides: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const base: Record<string, string | undefined> = { status: query.status === "all" ? undefined : query.status, q: query.q, ...overrides };
    for (const [k, v] of Object.entries(base)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? `/admin/custom-requests?${s}` : "/admin/custom-requests";
  };
  const tabs = [{ value: "all", label: "All" }, ...CUSTOM_REQUEST_STATUS.values.map((v) => ({ value: v, label: REQUEST_STATUS_LABEL[v] }))];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Custom requests</h1>
        <InternalBadge />
      </div>

      <nav aria-label="Request status" className="flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <Link
            key={t.value}
            href={href({ status: t.value === "all" ? undefined : t.value, page: undefined })}
            aria-current={query.status === t.value ? "page" : undefined}
            className={`rounded-full border px-3 py-1 text-sm ${query.status === t.value ? "bg-foreground text-background" : "hover:bg-muted"}`}
          >
            {t.label} <span className="text-xs opacity-70">{data.counts[t.value] ?? 0}</span>
          </Link>
        ))}
      </nav>

      <form method="get" className="flex flex-wrap items-center gap-2 rounded-xl border p-3">
        {query.status !== "all" ? <input type="hidden" name="status" value={query.status} /> : null}
        <input name="q" defaultValue={query.q} placeholder="Reference, item, customer name or email" aria-label="Search requests" className="min-w-60 flex-1 rounded-lg border bg-background px-2.5 py-1.5 text-sm" />
        <Button type="submit" size="sm" variant="outline">
          Search
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Reference</TableHead>
              <TableHead>Item</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Budget</TableHead>
              <TableHead>Photos</TableHead>
              <TableHead>Received</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                  No requests match.
                </TableCell>
              </TableRow>
            ) : null}
            {data.rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell>
                  <Link href={`/admin/custom-requests/${r.id}`} className="font-medium underline-offset-4 hover:underline">
                    {r.reference}
                  </Link>
                </TableCell>
                <TableCell>{r.itemName}</TableCell>
                <TableCell>
                  {r.firstName} {r.lastName}
                </TableCell>
                <TableCell>
                  <StatusChip value={r.status} label={REQUEST_STATUS_LABEL[r.status as CustomRequestStatus]} />
                </TableCell>
                <TableCell>{r.budgetBucket ? BUDGET_LABEL[r.budgetBucket as BudgetBucket] : "-"}</TableCell>
                <TableCell>{r.imageCount}</TableCell>
                <TableCell>{dateTime(r.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {pages > 1 ? (
        <nav aria-label="Pagination" className="flex items-center gap-3 text-sm">
          {query.page > 1 ? <Link href={href({ page: String(query.page - 1) })}>Previous</Link> : null}
          <span>
            Page {query.page} of {pages} ({data.total} requests)
          </span>
          {query.page < pages ? <Link href={href({ page: String(query.page + 1) })}>Next</Link> : null}
        </nav>
      ) : (
        <p className="text-sm text-muted-foreground">{data.total} requests</p>
      )}
    </div>
  );
}

export default function CustomRequestsPage({ searchParams }: PageProps<"/admin/custom-requests">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <CustomRequests searchParams={searchParams} />
    </Suspense>
  );
}
