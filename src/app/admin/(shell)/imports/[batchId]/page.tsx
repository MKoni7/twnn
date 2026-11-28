import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { Section } from "@/components/admin/fields";
import { ImageBulkUpload } from "@/components/admin/imports/image-bulk-upload";
import { MappingPanel } from "@/components/admin/imports/mapping-panel";
import { PublishPanel } from "@/components/admin/imports/publish-panel";
import { ReviewTable } from "@/components/admin/imports/review-table";
import { SelectionProvider } from "@/components/admin/imports/selection-context";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { listCategoriesAdmin } from "@/server/services/categories";
import { ColourwayPanel } from "@/components/admin/imports/colourway-panel";
import { NamesSizesPanel } from "@/components/admin/imports/names-sizes-panel";
import { aiSuggestEnabled, getBatch, IMPORT_PAGE_SIZE, listRows } from "@/server/services/imports";
import { listSuppliers } from "@/server/services/suppliers";
import {
  deleteRowAction,
  discardBatchAction,
  editRowAction,
  mapValueAction,
  publishChunkAction,
  quickFillAction,
  revalidateBatchAction,
  groupColourwaysAction,
  selectAllValidAction,
  selectRowsAction,
  suggestChunkAction,
} from "../actions";

export const metadata: Metadata = { title: "Import review", robots: { index: false, follow: false } };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const STATUSES = ["valid", "warning", "error", "published", "skipped"] as const;

async function Review({ params, searchParams }: { params: Promise<{ batchId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage();
  const { batchId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) notFound();
  const sp = await searchParams;
  const detail = await getBatch(batchId);
  if (!detail) notFound();
  const statusParam = first(sp.status);
  const status = STATUSES.find((s) => s === statusParam);
  const pageNum = Math.max(1, Number(first(sp.page)) || 1);
  const [list, categories, suppliers] = await Promise.all([
    listRows({ batchId, status, page: pageNum }),
    listCategoriesAdmin(),
    listSuppliers(),
  ]);
  const { batch, counts, selected, imageCount, unresolved } = detail;
  const open = batch.status === "review" || batch.status === "publishing";
  const pages = Math.max(1, Math.ceil(list.total / IMPORT_PAGE_SIZE));
  const href = (p: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== "") q.set(k, String(v));
    const s = q.toString();
    return `/admin/imports/${batchId}${s ? `?${s}` : ""}`;
  };
  const selectable = (counts.valid ?? 0) + (counts.warning ?? 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm">
            <Link href="/admin/imports" className="underline underline-offset-4">
              All imports
            </Link>
          </p>
          <h1 className="text-2xl font-semibold">{batch.fileName}</h1>
          <p className="text-sm text-muted-foreground">
            {batch.rowCount} rows · {batch.status} · prices shown with the current settings version #{list.settingsVersionId}
          </p>
        </div>
        {batch.status !== "publishing" ? (
          <ActionForm action={discardBatchAction} submitLabel="Discard this import" variant="destructive" success="Discarded.">
            <input type="hidden" name="batchId" value={batchId} />
          </ActionForm>
        ) : null}
      </div>

      <nav aria-label="Row status" className="flex flex-wrap gap-2 text-sm">
        <Link href={href({})} className={!status ? "font-semibold underline" : "underline-offset-4 hover:underline"}>
          All ({batch.rowCount})
        </Link>
        {STATUSES.map((s) => (
          <Link key={s} href={href({ status: s })} className={status === s ? "font-semibold underline" : "underline-offset-4 hover:underline"}>
            {s} ({counts[s] ?? 0})
          </Link>
        ))}
      </nav>

      {open ? (
        <>
          <MappingPanel
            batchId={batchId}
            unresolved={unresolved}
            categories={categories.filter((c) => c.active).map((c) => ({ value: c.id, label: `${c.parentName ? `${c.parentName} / ` : ""}${c.name}` }))}
            suppliers={suppliers.map((s) => ({ value: s.id, label: s.name }))}
            map={mapValueAction}
          />
          <Section title="Images (optional)" description="Rows can reference images by https URL (fetched safely when you publish) or by the name of a file you upload here.">
            <ImageBulkUpload batchId={batchId} revalidate={revalidateBatchAction} existing={imageCount} />
          </Section>
          <Section title="One product, several colours" description="When every album is the same item in a different colourway, show them as one product page with colour thumbnails.">
            <ColourwayPanel batchId={batchId} group={groupColourwaysAction} />
          </Section>
          <Section title="Names and sizes" description='Clean product names on one scheme, like "Oversized Zip-Up Hoodie", and size options.'>
            <NamesSizesPanel batchId={batchId} aiEnabled={aiSuggestEnabled()} suggest={suggestChunkAction} quickFill={quickFillAction} />
          </Section>
        </>
      ) : null}

      <SelectionProvider>
      <PublishPanel batchId={batchId} selected={selected} selectable={selectable} open={open} selectAll={selectAllValidAction} publish={publishChunkAction} />

      <ReviewTable
        batchId={batchId}
        open={open}
        editRow={editRowAction}
        selectRows={selectRowsAction}
        deleteRow={deleteRowAction}
        rows={list.rows.map((r) => ({
          id: r.id,
          rowNumber: r.rowNumber,
          status: r.status,
          selected: r.selected,
          issues: r.issues,
          normalized: r.normalized,
          productId: r.productId,
          thumbKeys: r.thumbKeys,
          photos: r.photos,
          preview: r.preview && {
            acquisitionCents: r.preview.acquisitionCents,
            recommendedCents: r.preview.recommendedCents,
            effectiveCents: r.preview.effectiveCents,
            marginCents: r.preview.marginCents,
            overridden: r.preview.overridden,
            standaloneLogisticsCents: r.preview.standaloneLogisticsCents,
          },
        }))}
      />
      </SelectionProvider>

      {pages > 1 ? (
        <nav aria-label="Pagination" className="flex items-center gap-3 text-sm">
          {list.page > 1 ? <Link href={href({ status, page: list.page - 1 })}>Previous</Link> : null}
          <span>
            Page {list.page} of {pages}
          </span>
          {list.page < pages ? <Link href={href({ status, page: list.page + 1 })}>Next</Link> : null}
        </nav>
      ) : null}
    </div>
  );
}

export default function ImportReviewPage({ params, searchParams }: PageProps<"/admin/imports/[batchId]">) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <Review params={params} searchParams={searchParams} />
    </Suspense>
  );
}
