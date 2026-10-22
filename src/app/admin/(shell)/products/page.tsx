import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { cad, dateTime } from "@/components/admin/format";
import { InternalBadge, StatusChip } from "@/components/admin/fields";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { listCategoriesAdmin } from "@/server/services/categories";
import { ADMIN_PAGE_SIZE, listProductsAdmin } from "@/server/services/products";
import { bulkStatusAction } from "./actions";

export const metadata: Metadata = { title: "Products", robots: { index: false, follow: false } };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function ProductsList({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const sp = await searchParams;
  const filter = {
    q: first(sp.q) || undefined,
    status: first(sp.status) || undefined,
    categoryId: first(sp.category) || undefined,
    verified: first(sp.verified) === "1" ? true : undefined,
    missing: first(sp.missing) || undefined,
    page: first(sp.page) || 1,
  };
  const [data, categories] = await Promise.all([
    listProductsAdmin(filter).catch(() => ({ items: [], total: 0, page: 1, pageSize: ADMIN_PAGE_SIZE })),
    listCategoriesAdmin(),
  ]);
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const link = (page: number) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && k !== "page") p.set(k, v);
    p.set("page", String(page));
    return `/admin/products?${p}`;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Products</h1>
        <Button asChild size="sm">
          <Link href="/admin/products/new">New product</Link>
        </Button>
      </div>

      <form className="grid gap-2 rounded-xl border p-3 sm:grid-cols-6" method="get">
        <input name="q" defaultValue={filter.q} placeholder="Search name, slug, brand" className="rounded-lg border bg-background px-2.5 py-1.5 text-sm sm:col-span-2" />
        <select name="status" defaultValue={filter.status ?? ""} className="rounded-lg border bg-background px-2 py-1.5 text-sm" aria-label="Status">
          <option value="">Any status</option>
          {["draft", "active", "inactive", "archived"].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select name="category" defaultValue={filter.categoryId ?? ""} className="rounded-lg border bg-background px-2 py-1.5 text-sm" aria-label="Category">
          <option value="">Any category</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.parentId ? "  - " : ""}
              {c.name}
            </option>
          ))}
        </select>
        <select name="missing" defaultValue={filter.missing ?? ""} className="rounded-lg border bg-background px-2 py-1.5 text-sm" aria-label="Missing">
          <option value="">Nothing missing</option>
          <option value="weight">Missing weight</option>
          <option value="image">Missing image</option>
          <option value="price">Missing price</option>
        </select>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1 text-sm">
            <input type="checkbox" name="verified" value="1" defaultChecked={filter.verified === true} /> Verified
          </label>
          <Button type="submit" size="sm" variant="outline">
            Filter
          </Button>
        </div>
      </form>

      <ActionForm action={bulkStatusAction} hideSubmit className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">{data.total} products. For selected:</span>
          <Button type="submit" name="status" value="active" size="sm" variant="outline">
            Activate
          </Button>
          <Button type="submit" name="status" value="inactive" size="sm" variant="outline">
            Deactivate
          </Button>
        </div>
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8" />
                <TableHead>Name</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>
                  From price <InternalBadge />
                </TableHead>
                <TableHead>Tiers</TableHead>
                <TableHead>Images</TableHead>
                <TableHead>Weight</TableHead>
                <TableHead>Updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="py-8 text-center text-muted-foreground">
                    No products match.
                  </TableCell>
                </TableRow>
              ) : null}
              {data.items.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>
                    <input type="checkbox" name="productIds" value={p.id} aria-label={`Select ${p.name}`} />
                  </TableCell>
                  <TableCell>
                    <Link href={`/admin/products/${p.id}`} className="font-medium underline-offset-4 hover:underline">
                      {p.name}
                    </Link>
                    <div className="text-xs text-muted-foreground">
                      {p.slug}
                      {p.brand ? ` · ${p.brand}` : ""}
                      {p.isVerifiedQuality ? " · Verified" : ""}
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusChip value={p.status} />
                  </TableCell>
                  <TableCell>{p.categoryName}</TableCell>
                  <TableCell>{p.fromPriceCents === null ? <StatusChip value="no" label="Missing" /> : cad(p.fromPriceCents)}</TableCell>
                  <TableCell>{p.tierCount}</TableCell>
                  <TableCell>{p.imageCount === 0 ? <StatusChip value="no" label="None" /> : p.imageCount}</TableCell>
                  <TableCell>{p.hasWeight ? <StatusChip value="yes" label="OK" /> : <StatusChip value="no" label="Missing" />}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs">{dateTime(p.updatedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </ActionForm>

      {pages > 1 ? (
        <nav aria-label="Pagination" className="flex items-center gap-2 text-sm">
          {data.page > 1 ? <Link href={link(data.page - 1)}>Previous</Link> : null}
          <span>
            Page {data.page} of {pages}
          </span>
          {data.page < pages ? <Link href={link(data.page + 1)}>Next</Link> : null}
        </nav>
      ) : null}
    </div>
  );
}

export default function ProductsPage({ searchParams }: PageProps<"/admin/products">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <ProductsList searchParams={searchParams} />
    </Suspense>
  );
}
