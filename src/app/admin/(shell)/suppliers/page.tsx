import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { InternalBadge, StatusChip } from "@/components/admin/fields";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { listSuppliers } from "@/server/services/suppliers";

export const metadata: Metadata = { title: "Suppliers", robots: { index: false, follow: false } };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function Suppliers({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const q = first(sp.q)?.slice(0, 100) || undefined;
  const archived = first(sp.archived) === "1";
  const rows = await listSuppliers({ q, includeArchived: archived });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Suppliers</h1>
        <InternalBadge />
        <Button asChild size="sm" className="ml-auto">
          <Link href="/admin/suppliers/new">New supplier</Link>
        </Button>
      </div>
      <form method="get" className="flex flex-wrap items-center gap-2 rounded-xl border p-3">
        <input name="q" defaultValue={q} placeholder="Search name, contact, specialization" className="min-w-60 flex-1 rounded-lg border bg-background px-2.5 py-1.5 text-sm" />
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" name="archived" value="1" defaultChecked={archived} /> Include archived
        </label>
        <Button type="submit" size="sm" variant="outline">
          Filter
        </Button>
      </form>
      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Platform</TableHead>
              <TableHead>Specialization</TableHead>
              <TableHead>Reliability</TableHead>
              <TableHead>Speed (days)</TableHead>
              <TableHead>Linked products</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                  No suppliers.
                </TableCell>
              </TableRow>
            ) : null}
            {rows.map((s) => (
              <TableRow key={s.id}>
                <TableCell>
                  <Link href={`/admin/suppliers/${s.id}`} className="font-medium underline-offset-4 hover:underline">
                    {s.name}
                  </Link>
                </TableCell>
                <TableCell>{s.platform}</TableCell>
                <TableCell>{s.specialization ?? "-"}</TableCell>
                <TableCell>{s.reliability ?? "-"}</TableCell>
                <TableCell>{s.processingSpeedDays ?? "-"}</TableCell>
                <TableCell>{s.linkedProducts}</TableCell>
                <TableCell>{s.archivedAt ? <StatusChip value="archived" /> : <StatusChip value="active" />}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

export default function SuppliersPage({ searchParams }: PageProps<"/admin/suppliers">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <Suppliers searchParams={searchParams} />
    </Suspense>
  );
}
