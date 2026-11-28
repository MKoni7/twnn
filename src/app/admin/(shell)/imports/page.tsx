import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { dateTime } from "@/components/admin/format";
import { Section, StatusChip } from "@/components/admin/fields";
import { ImportUploadForm } from "@/components/admin/imports/upload-form";
import { YupooBookmarkletLink } from "@/components/admin/imports/yupoo-bookmarklet-link";
import { YupooImportForm } from "@/components/admin/imports/yupoo-form";
import { TrashButton } from "@/components/admin/trash-button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { listBatches } from "@/server/services/imports";
import { discardBatchFromListAction, revalidateBatchAction } from "./actions";

export const metadata: Metadata = { title: "Catalogue imports", robots: { index: false, follow: false } };

async function Imports() {
  await requireAdminPage();
  const batches = await listBatches().catch(() => []);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Catalogue imports</h1>
        <p className="text-sm text-muted-foreground">Upload → review → fix → select → publish. Manual entry stays available under Products.</p>
      </div>

      <Section title="1. Upload a file" description="CSV or Excel (.xlsx). Formulas are never calculated: only the values saved in the file are read.">
        <p className="text-sm">
          Template:{" "}
          <a className="underline underline-offset-4" href="/api/imports/template?format=csv" download>
            CSV
          </a>{" "}
          ·{" "}
          <a className="underline underline-offset-4" href="/api/imports/template?format=xlsx" download>
            Excel
          </a>
          . Required columns: <code>product_name</code>, <code>category</code>, <code>cny_cost</code>. Use only lawful goods; branded items need a legitimate-goods attestation on each product before they can go live.
        </p>
        <ImportUploadForm />
      </Section>

      <Section
        title="Or import from Yupoo, Taobao or Weidian in one click"
        description="A bookmark that copies the product, album or store page you are looking at (title, ¥ price, link and photos) into a new import. One product row per album or listing."
      >
        <YupooBookmarkletLink />
      </Section>

      <Section
        title="Or paste Yupoo links and add saved photos"
        description="Paste album links and add the photos you saved from each album. The album title, the ¥ price in it and the link are filled in for you; one product row per album."
      >
        <YupooImportForm revalidate={revalidateBatchAction} />
      </Section>

      <Section title="Recent imports">
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>File</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Rows</TableHead>
                <TableHead>Valid</TableHead>
                <TableHead>Warnings</TableHead>
                <TableHead>Errors</TableHead>
                <TableHead>Published</TableHead>
                <TableHead>Uploaded</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">Delete</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {batches.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="py-8 text-center text-muted-foreground">
                    No imports yet.
                  </TableCell>
                </TableRow>
              ) : null}
              {batches.map((b) => (
                <TableRow key={b.id}>
                  <TableCell>
                    <Link href={`/admin/imports/${b.id}`} className="font-medium underline-offset-4 hover:underline">
                      {b.fileName}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <StatusChip value={b.status === "completed" ? "completed" : b.status === "failed" ? "failed" : "draft"} label={b.status} />
                  </TableCell>
                  <TableCell>{b.rowCount}</TableCell>
                  <TableCell>{b.counts.valid ?? 0}</TableCell>
                  <TableCell>{b.counts.warning ?? 0}</TableCell>
                  <TableCell>{b.counts.error ?? 0}</TableCell>
                  <TableCell>{b.counts.published ?? 0}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs">{dateTime(b.createdAt)}</TableCell>
                  <TableCell>
                    {b.status === "publishing" ? null : (
                      <TrashButton
                        action={discardBatchFromListAction.bind(null, b.id)}
                        label={`Delete import ${b.fileName}`}
                        confirmText={`Delete the import "${b.fileName}"? Its rows and unpublished photos are removed; products already published from it stay. This cannot be undone.`}
                      />
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Section>
    </div>
  );
}

export default function ImportsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <Imports />
    </Suspense>
  );
}
