import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { InternalBadge } from "@/components/admin/fields";
import { dateTime } from "@/components/admin/format";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { listCustomers } from "@/server/services/customers-admin";

export const metadata: Metadata = { title: "Customers", robots: { index: false, follow: false } };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function Customers({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const data = await listCustomers(Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, first(v)])));
  const { query } = data;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const href = (page: number) => {
    const p = new URLSearchParams();
    if (query.q) p.set("q", query.q);
    if (page > 1) p.set("page", String(page));
    const s = p.toString();
    return s ? `/admin/customers?${s}` : "/admin/customers";
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Customers</h1>
        <InternalBadge />
      </div>

      <form method="get" className="flex flex-wrap items-center gap-2 rounded-xl border p-3">
        <input name="q" defaultValue={query.q} placeholder="Name, email, phone or Instagram" aria-label="Search customers" className="min-w-60 flex-1 rounded-lg border bg-background px-2.5 py-1.5 text-sm" />
        <Button type="submit" size="sm" variant="outline">
          Search
        </Button>
      </form>

      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>Orders</TableHead>
              <TableHead>Last order</TableHead>
              <TableHead>Created</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                  No customers match.
                </TableCell>
              </TableRow>
            ) : null}
            {data.rows.map((c) => (
              <TableRow key={c.id}>
                <TableCell>
                  <Link href={`/admin/customers/${c.id}`} className="font-medium underline-offset-4 hover:underline">
                    {c.firstName} {c.lastName}
                  </Link>
                  {c.piiDeletedAt ? <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs">Personal data deleted</span> : null}
                </TableCell>
                <TableCell>{c.email ?? "-"}</TableCell>
                <TableCell>{c.phone ?? "-"}</TableCell>
                <TableCell>{c.orderCount}</TableCell>
                <TableCell>{c.lastOrderAt ? dateTime(c.lastOrderAt) : "-"}</TableCell>
                <TableCell>{dateTime(c.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {pages > 1 ? (
        <nav aria-label="Pagination" className="flex items-center gap-3 text-sm">
          {query.page > 1 ? <Link href={href(query.page - 1)}>Previous</Link> : null}
          <span>
            Page {query.page} of {pages} ({data.total} customers)
          </span>
          {query.page < pages ? <Link href={href(query.page + 1)}>Next</Link> : null}
        </nav>
      ) : (
        <p className="text-sm text-muted-foreground">{data.total} customers</p>
      )}
    </div>
  );
}

export default function CustomersPage({ searchParams }: PageProps<"/admin/customers">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <Customers searchParams={searchParams} />
    </Suspense>
  );
}
