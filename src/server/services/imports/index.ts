import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import { ImportRowEditInput, ImportSelectInput } from "@/contracts/inputs";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { processImage } from "@/lib/images/process";
import { getStorage } from "@/lib/storage";
import { assertActiveAdmin, InputError, parseInput, writeAudit } from "../common";
import { loadContext } from "./context";
import { deleteStoredImage, storeProcessedImage } from "./images";
import {
  BatchIdInput,
  ImportRowDeleteInput,
  IMPORT_FILE_NAME_MAX,
  IMPORT_MAX_IMAGES_PER_BATCH,
  IMPORT_PAGE_SIZE,
  MapValueInput,
  RowListFilter,
  SelectAllValidInput,
} from "./inputs";
import { cleanLine, cleanRow, isEditableField, type NormalizedRow, splitRefs } from "./normalize";
import { detectFileType, parseImportFile } from "./parse";
import { isFinal, requireOpenBatch, revalidate } from "./review-core";
import { effectiveKey, type Issue, type RowPreview, validateBatch, validateRow } from "./validate";

export { publishChunk, type PublishSummary } from "./publish";
export { aiSuggestEnabled, quickFill, suggestChunk, type SuggestSummary } from "./ai-suggest";
export { groupColourways } from "./colourway-groups";
export { buildCsvTemplate, buildXlsxTemplate } from "./template";
export { COLUMNS } from "./normalize";
export { IMPORT_PAGE_SIZE } from "./inputs";

const { importBatches, importRows, importImages, products } = schema;

const NIL_UUID = "00000000-0000-0000-0000-000000000000";

// ── Upload / parse ───────────────────────────────────────────────────────────

export type UploadResult = {
  batchId: string;
  rowCount: number;
  counts: { valid: number; warning: number; error: number };
  unknownHeaders: string[];
  duplicateHeaders: string[];
  notes: string[];
};

/** Upload -> Parse -> store the raw file privately -> create the batch with validated rows. */
export async function createImportBatch(admin: AdminSession, input: { fileName: string; bytes: Uint8Array }): Promise<UploadResult> {
  await assertActiveAdmin(db, admin);
  const fileName = cleanLine(input.fileName.split(/[\\/]/).pop() ?? "", IMPORT_FILE_NAME_MAX) || "import";
  const type = detectFileType(fileName, input.bytes);
  const parsed = await parseImportFile(input.bytes, type);

  const normalized = parsed.rows.map((r) => cleanRow(r.cells));
  const loaded = await loadContext(db, NIL_UUID, normalized);
  const results = validateBatch(
    parsed.rows.map((r, i) => ({ id: String(i), rowNumber: r.rowNumber, normalized: normalized[i]! })),
    loaded.ctx,
  );

  const fileKey = `imports/${randomUUID()}.${type}`;
  const storage = getStorage();
  await storage.put("private", fileKey, input.bytes, {
    contentType: type === "csv" ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  try {
    return await db.transaction(async (tx) => {
      await assertActiveAdmin(tx, admin);
      const [batch] = await tx
        .insert(importBatches)
        .values({ fileKey, fileName, fileType: type, status: "review", rowCount: parsed.rows.length, createdBy: admin.adminId, settingsVersionId: loaded.settings.id })
        .returning({ id: importBatches.id });
      const batchId = batch!.id;
      const counts = { valid: 0, warning: 0, error: 0 };
      const values = parsed.rows.map((r, i) => {
        const res = results[i]!;
        counts[res.status]++;
        return { batchId, rowNumber: r.rowNumber, raw: r.raw, normalized: normalized[i]!, issues: res.issues, status: res.status, selected: false };
      });
      for (let i = 0; i < values.length; i += 500) await tx.insert(importRows).values(values.slice(i, i + 500));
      await writeAudit(tx, admin, { action: "import.upload", entityType: "import_batch", entityId: batchId, after: { fileName, fileType: type, rows: values.length, counts } });
      return { batchId, rowCount: values.length, counts, unknownHeaders: parsed.unknownHeaders, duplicateHeaders: parsed.duplicateHeaders, notes: parsed.notes };
    });
  } catch (e) {
    await storage.delete("private", fileKey).catch(() => {});
    throw e;
  }
}

// ── Reads ────────────────────────────────────────────────────────────────────

export type BatchListItem = typeof importBatches.$inferSelect & { counts: Record<string, number> };

export async function listBatches(): Promise<BatchListItem[]> {
  const batches = await db.select().from(importBatches).orderBy(desc(importBatches.createdAt)).limit(100);
  if (batches.length === 0) return [];
  const counts = await db
    .select({ batchId: importRows.batchId, status: importRows.status, n: sql<number>`count(*)::int` })
    .from(importRows)
    .where(inArray(importRows.batchId, batches.map((b) => b.id)))
    .groupBy(importRows.batchId, importRows.status);
  return batches.map((b) => ({
    ...b,
    counts: Object.fromEntries(counts.filter((c) => c.batchId === b.id).map((c) => [c.status, c.n])),
  }));
}

export type Unresolved = { category: { category: string; subcategory: string; rows: number }[]; supplier: { name: string; rows: number }[] };

export async function getBatch(batchId: string) {
  const [batch] = await db.select().from(importBatches).where(eq(importBatches.id, batchId));
  if (!batch) return null;
  const counts = await db
    .select({ status: importRows.status, n: sql<number>`count(*)::int` })
    .from(importRows)
    .where(eq(importRows.batchId, batchId))
    .groupBy(importRows.status);
  const [sel] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(importRows)
    .where(and(eq(importRows.batchId, batchId), eq(importRows.selected, true), inArray(importRows.status, ["valid", "warning"])));
  const [img] = await db.select({ n: sql<number>`count(*)::int` }).from(importImages).where(eq(importImages.batchId, batchId));

  const cat = await db.execute<{ category: string | null; subcategory: string | null; n: number }>(sql`
    select normalized->>'category' as category, normalized->>'subcategory' as subcategory, count(*)::int as n
    from import_rows
    where batch_id = ${batchId} and status = 'error' and issues @> '[{"field":"category","severity":"error"}]'::jsonb
    group by 1, 2 order by n desc limit 100`);
  const sup = await db.execute<{ name: string | null; n: number }>(sql`
    select normalized->>'supplier' as name, count(*)::int as n
    from import_rows
    where batch_id = ${batchId} and status = 'error' and issues @> '[{"field":"supplier","severity":"error"}]'::jsonb
    group by 1 order by n desc limit 100`);
  const unresolved: Unresolved = {
    // A blank category is included too, so rows with none (e.g. Yupoo imports) can all be given one at once.
    category: Array.from(cat).map((r) => ({ category: r.category ?? "", subcategory: r.subcategory ?? "", rows: r.n })),
    supplier: Array.from(sup)
      .filter((r) => r.name)
      .map((r) => ({ name: r.name!, rows: r.n })),
  };
  return {
    batch,
    counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) as Record<string, number>,
    selected: sel?.n ?? 0,
    imageCount: img?.n ?? 0,
    unresolved,
  };
}

export type RowView = {
  id: string;
  rowNumber: number;
  status: string;
  selected: boolean;
  issues: Issue[];
  normalized: NormalizedRow;
  productId: string | null;
  preview: RowPreview | null;
  /** Storage keys of the row's first uploaded photos (admin thumbnails, at most 3). */
  thumbKeys: string[];
  /** Every uploaded photo of the row in image_refs order (ref name + storage key), for choosing the cover. */
  photos: { ref: string; key: string }[];
};

const IMPORT_THUMBS = 3;

export async function listRows(rawFilter: unknown): Promise<{ rows: RowView[]; total: number; page: number; pageSize: number; settingsVersionId: number }> {
  const f = parseInput(RowListFilter, rawFilter);
  const where = and(eq(importRows.batchId, f.batchId), f.status ? eq(importRows.status, f.status) : undefined);
  const [total] = await db.select({ n: sql<number>`count(*)::int` }).from(importRows).where(where);
  const rows = await db
    .select()
    .from(importRows)
    .where(where)
    .orderBy(asc(importRows.rowNumber))
    .limit(IMPORT_PAGE_SIZE)
    .offset((f.page - 1) * IMPORT_PAGE_SIZE);
  const loaded = await loadContext(db, f.batchId, rows.map((r) => (r.normalized ?? {}) as NormalizedRow));
  // First uploaded photos per row (of the 10 refs a row can use), for the review thumbnails (https refs are not fetched until publish). Several,
  // because a Yupoo album often starts with a size chart rather than the item itself.
  const rowFiles = new Map(
    rows.map((r) => [
      r.id,
      splitRefs(((r.normalized ?? {}) as NormalizedRow).image_refs)
        .filter((ref) => !ref.includes("://"))
        .slice(0, 10)
        .map((ref) => ref.toLowerCase()),
    ]),
  );
  const fileKeys = [...new Set([...rowFiles.values()].flat())];
  const thumbs = new Map<string, string>();
  if (fileKeys.length) {
    const found = await db
      .select({ fileKey: importImages.fileKey, storageKey: importImages.storageKey })
      .from(importImages)
      .where(and(eq(importImages.batchId, f.batchId), inArray(importImages.fileKey, fileKeys)));
    for (const i of found) thumbs.set(i.fileKey, i.storageKey);
  }
  return {
    rows: rows.map((r) => {
      const normalized = (r.normalized ?? {}) as NormalizedRow;
      return {
        id: r.id,
        rowNumber: r.rowNumber,
        status: r.status,
        selected: r.selected,
        issues: (r.issues ?? []) as Issue[],
        normalized,
        productId: r.productId,
        preview: validateRow(normalized, loaded.ctx).preview,
        // The first photos that were really uploaded (some Yupoo photos never copy).
        thumbKeys: (rowFiles.get(r.id) ?? []).flatMap((k) => thumbs.get(k) ?? []).slice(0, IMPORT_THUMBS),
        photos: (rowFiles.get(r.id) ?? []).flatMap((ref) => (thumbs.has(ref) ? [{ ref, key: thumbs.get(ref)! }] : [])),
      };
    }),
    total: total?.n ?? 0,
    page: f.page,
    pageSize: IMPORT_PAGE_SIZE,
    settingsVersionId: loaded.settings.id,
  };
}

// ── Re-validation ────────────────────────────────────────────────────────────

export async function revalidateBatch(admin: AdminSession, raw: unknown): Promise<{ changed: number }> {
  const { batchId } = parseInput(BatchIdInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    await requireOpenBatch(tx, batchId);
    return { changed: await revalidate(tx, batchId) };
  });
}

// ── Edit / map / select ──────────────────────────────────────────────────────

export async function editRow(admin: AdminSession, raw: unknown): Promise<{ status: string; issues: Issue[] }> {
  const input = parseInput(ImportRowEditInput, raw);
  const bad = Object.keys(input.normalized).filter((k) => !isEditableField(k));
  if (bad.length) throw new InputError("Unknown field.", { normalized: [`Cannot edit: ${bad.join(", ")}`] });
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [row] = await tx.select().from(importRows).where(eq(importRows.id, input.rowId)).for("update");
    if (!row) throw new DomainError("NOT_FOUND", "Row not found.");
    await requireOpenBatch(tx, row.batchId);
    if (isFinal(row.status)) throw new DomainError("CONFLICT", "That row was already published or skipped.");
    const before = (row.normalized ?? {}) as NormalizedRow;
    const merged = cleanRow({ ...before, ...input.normalized });
    await tx.update(importRows).set({ normalized: merged }).where(eq(importRows.id, row.id));
    await revalidate(tx, row.batchId);
    const [after] = await tx.select({ status: importRows.status, issues: importRows.issues }).from(importRows).where(eq(importRows.id, row.id));
    const changedKeys = Object.keys(input.normalized).filter((k) => (before[k as keyof NormalizedRow] ?? "") !== (merged[k as keyof NormalizedRow] ?? ""));
    await writeAudit(tx, admin, {
      action: "import.row_edit",
      entityType: "import_batch",
      entityId: row.batchId,
      before: { row: row.rowNumber, ...Object.fromEntries(changedKeys.map((k) => [k, before[k as keyof NormalizedRow] ?? null])) },
      after: { row: row.rowNumber, ...Object.fromEntries(changedKeys.map((k) => [k, merged[k as keyof NormalizedRow] ?? null])) },
    });
    return { status: after!.status, issues: (after!.issues ?? []) as Issue[] };
  });
}

/** Rewrites an unresolved category/supplier name on every open row of the batch, then re-validates. */
export async function mapValue(admin: AdminSession, raw: unknown): Promise<{ rows: number }> {
  const input = parseInput(MapValueInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    await requireOpenBatch(tx, input.batchId);
    let rows: number;
    if (input.field === "category") {
      const [cat] = await tx.select({ slug: schema.categories.slug }).from(schema.categories).where(eq(schema.categories.id, input.categoryId));
      if (!cat) throw new InputError("Choose a category.", { categoryId: ["Choose an existing category."] });
      const res = await tx.execute(sql`
        update import_rows set normalized = (normalized - 'subcategory') || jsonb_build_object('category', ${cat.slug}::text)
        where batch_id = ${input.batchId} and status not in ('published','skipped')
          and coalesce(normalized->>'category','') = ${input.from} and coalesce(normalized->>'subcategory','') = ${input.fromSub}`);
      rows = res.count;
      await writeAudit(tx, admin, { action: "import.map_category", entityType: "import_batch", entityId: input.batchId, after: { from: input.from, fromSub: input.fromSub, categoryId: input.categoryId, rows } });
    } else if (input.to === "create") {
      const res = await tx.execute(sql`
        update import_rows set normalized = normalized || '{"create_supplier":"yes"}'::jsonb
        where batch_id = ${input.batchId} and status not in ('published','skipped') and coalesce(normalized->>'supplier','') = ${input.from}`);
      rows = res.count;
      await writeAudit(tx, admin, { action: "import.map_supplier", entityType: "import_batch", entityId: input.batchId, after: { from: input.from, create: true, rows } });
    } else {
      const [sup] = await tx.select({ name: schema.suppliers.name }).from(schema.suppliers).where(eq(schema.suppliers.id, input.to));
      if (!sup) throw new InputError("Choose a supplier.", { to: ["Choose an existing supplier."] });
      const res = await tx.execute(sql`
        update import_rows set normalized = (normalized - 'create_supplier') || jsonb_build_object('supplier', ${sup.name}::text)
        where batch_id = ${input.batchId} and status not in ('published','skipped') and coalesce(normalized->>'supplier','') = ${input.from}`);
      rows = res.count;
      await writeAudit(tx, admin, { action: "import.map_supplier", entityType: "import_batch", entityId: input.batchId, after: { from: input.from, supplierId: input.to, rows } });
    }
    await revalidate(tx, input.batchId);
    return { rows };
  });
}

/** Select/deselect rows. Only valid/warning rows can be selected; a product's rows (same key) move together. */
export async function setRowsSelected(admin: AdminSession, raw: unknown): Promise<{ changed: number }> {
  const input = parseInput(ImportSelectInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    await requireOpenBatch(tx, input.batchId);
    const open = await tx
      .select({ id: importRows.id, status: importRows.status, normalized: importRows.normalized })
      .from(importRows)
      .where(and(eq(importRows.batchId, input.batchId), inArray(importRows.status, ["valid", "warning"])));
    const asked = new Set(input.rowIds);
    const keys = new Set(open.filter((r) => asked.has(r.id)).map((r) => effectiveKey((r.normalized ?? {}) as NormalizedRow)));
    const ids = open.filter((r) => keys.has(effectiveKey((r.normalized ?? {}) as NormalizedRow))).map((r) => r.id);
    if (ids.length === 0) return { changed: 0 };
    const res = await tx.update(importRows).set({ selected: input.selected }).where(inArray(importRows.id, ids)).returning({ id: importRows.id });
    return { changed: res.length };
  });
}

export async function setAllValidSelected(admin: AdminSession, raw: unknown): Promise<{ changed: number }> {
  const input = parseInput(SelectAllValidInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    await requireOpenBatch(tx, input.batchId);
    const res = await tx
      .update(importRows)
      .set({ selected: input.selected })
      .where(and(eq(importRows.batchId, input.batchId), inArray(importRows.status, ["valid", "warning"])))
      .returning({ id: importRows.id });
    return { changed: res.length };
  });
}

// ── Bulk images ──────────────────────────────────────────────────────────────

/** One uploaded image for filename matching: re-encoded to WebP, stored publicly under a generated key. */
export async function storeImportImage(admin: AdminSession, input: { batchId: string; fileName: string; bytes: Uint8Array }) {
  await assertActiveAdmin(db, admin);
  const fileName = cleanLine(input.fileName.split(/[\\/]/).pop() ?? "", IMPORT_FILE_NAME_MAX);
  if (!/^[^/\\]{1,200}\.(jpe?g|png|webp)$/i.test(fileName)) throw new InputError("Image file names must end in .jpg, .jpeg, .png or .webp.");
  const fileKey = fileName.toLowerCase();
  const [batch] = await db.select({ status: importBatches.status }).from(importBatches).where(eq(importBatches.id, input.batchId));
  if (!batch) throw new DomainError("NOT_FOUND", "Import batch not found.");
  if (batch.status !== "review" && batch.status !== "publishing") throw new DomainError("CONFLICT", "This import is closed.");
  const [count] = await db.select({ n: sql<number>`count(*)::int` }).from(importImages).where(eq(importImages.batchId, input.batchId));
  const processed = await processImage(input.bytes);
  const stored = await storeProcessedImage(processed);
  try {
    const replaced = await db.transaction(async (tx) => {
      await assertActiveAdmin(tx, admin);
      const [old] = await tx.select().from(importImages).where(and(eq(importImages.batchId, input.batchId), eq(importImages.fileKey, fileKey))).for("update");
      if (old?.productId) throw new DomainError("CONFLICT", `"${fileName}" was already used by a published product.`);
      if (!old && (count?.n ?? 0) >= IMPORT_MAX_IMAGES_PER_BATCH) throw new DomainError("CONFLICT", `At most ${IMPORT_MAX_IMAGES_PER_BATCH} images per import.`);
      if (old) {
        await tx.update(importImages).set({ fileName, storageKey: stored.key, width: stored.width, height: stored.height }).where(eq(importImages.id, old.id));
      } else {
        await tx.insert(importImages).values({ batchId: input.batchId, fileName, fileKey, storageKey: stored.key, width: stored.width, height: stored.height });
      }
      return old?.storageKey ?? null;
    });
    if (replaced) await deleteStoredImage(replaced);
    return { fileName, width: stored.width, height: stored.height, replaced: replaced !== null };
  } catch (e) {
    await deleteStoredImage(stored.key);
    throw e;
  }
}

// ── Discard ──────────────────────────────────────────────────────────────────

/** Deletes a batch, its rows, its unclaimed bulk images (and files) and the raw upload. Published products are untouched. */
/**
 * Removes one unpublished row from an open import. Its uploaded photos go too, unless another row of the batch
 * names the same file; the rest of the batch is re-validated (colourway groups and duplicates span rows).
 */
export async function deleteRow(admin: AdminSession, raw: unknown): Promise<void> {
  const input = parseInput(ImportRowDeleteInput, raw);
  const orphanKeys = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [row] = await tx.select().from(importRows).where(eq(importRows.id, input.rowId)).for("update");
    if (!row || row.batchId !== input.batchId) throw new DomainError("NOT_FOUND", "Row not found.");
    const batch = await requireOpenBatch(tx, row.batchId);
    if (batch.status === "publishing") throw new DomainError("CONFLICT", "Finish or pause publishing before deleting rows.");
    if (row.productId || row.status === "published") throw new DomainError("CONFLICT", "That row was already published. Delete or archive the product instead.");
    const refsOf = (n: unknown) => splitRefs(String((n as NormalizedRow | null)?.image_refs ?? "")).map((r) => r.toLowerCase());
    const mine = refsOf(row.normalized);
    const others = await tx.select({ normalized: importRows.normalized }).from(importRows).where(and(eq(importRows.batchId, row.batchId), sql`${importRows.id} <> ${row.id}`));
    const used = new Set(others.flatMap((o) => refsOf(o.normalized)));
    const drop = mine.filter((r) => !used.has(r));
    const imgs = drop.length
      ? await tx
          .delete(importImages)
          .where(and(eq(importImages.batchId, row.batchId), inArray(importImages.fileKey, drop), sql`${importImages.productId} is null`))
          .returning({ key: importImages.storageKey })
      : [];
    await tx.delete(importRows).where(eq(importRows.id, row.id));
    await tx.update(importBatches).set({ rowCount: sql`greatest(${importBatches.rowCount} - 1, 0)` }).where(eq(importBatches.id, row.batchId));
    await revalidate(tx, row.batchId);
    await writeAudit(tx, admin, {
      action: "import.row_delete",
      entityType: "import_batch",
      entityId: row.batchId,
      before: { row: row.rowNumber, name: (row.normalized as NormalizedRow | null)?.product_name ?? null, images: imgs.length },
    });
    return imgs.map((i) => i.key);
  });
  await Promise.allSettled(orphanKeys.map((k) => deleteStoredImage(k)));
}

export async function discardBatch(admin: AdminSession, raw: unknown): Promise<void> {
  const { batchId } = parseInput(BatchIdInput, raw);
  const { fileKey, orphanKeys } = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [batch] = await tx.select().from(importBatches).where(eq(importBatches.id, batchId)).for("update");
    if (!batch) throw new DomainError("NOT_FOUND", "Import batch not found.");
    if (batch.status === "publishing") throw new DomainError("CONFLICT", "Finish or pause publishing before discarding this import.");
    const imgs = await tx.select({ key: importImages.storageKey, productId: importImages.productId }).from(importImages).where(eq(importImages.batchId, batchId));
    const [pub] = await tx.select({ n: sql<number>`count(*)::int` }).from(importRows).where(and(eq(importRows.batchId, batchId), eq(importRows.status, "published")));
    await writeAudit(tx, admin, { action: "import.discard", entityType: "import_batch", entityId: batchId, before: { fileName: batch.fileName, rows: batch.rowCount, published: pub?.n ?? 0 } });
    // import_rows.product_id and import_images cascade with the batch; products are never touched.
    await tx.delete(importBatches).where(eq(importBatches.id, batchId));
    return { fileKey: batch.fileKey, orphanKeys: imgs.filter((i) => !i.productId).map((i) => i.key) };
  });
  await getStorage().delete("private", fileKey).catch(() => {});
  await Promise.allSettled(orphanKeys.map((k) => deleteStoredImage(k)));
}

/** For tests/diagnostics: products created from a batch. */
export async function productIdsOfBatch(batchId: string): Promise<string[]> {
  const rows = await db
    .select({ id: importRows.productId })
    .from(importRows)
    .innerJoin(products, eq(products.id, importRows.productId))
    .where(eq(importRows.batchId, batchId));
  return [...new Set(rows.map((r) => r.id!))];
}

