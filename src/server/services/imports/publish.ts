import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import { ImportPublishInput } from "@/contracts/inputs";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { mapWithConcurrency } from "@/lib/concurrency";
import { logger } from "@/lib/logger";
import { assertActiveAdmin, InputError, parseInput, pgErrorCode, writeAudit } from "../common";
import { priceTier, recomputeProductLogistics, type Executor, type SettingsVersion } from "../pricing";
import { publishIssues } from "../products";
import { loadContext } from "./context";
import { deleteStoredImage, describeImageFailure, fetchAndStoreImage, type StoredImage } from "./images";
import type { NormalizedRow } from "./normalize";
import { type Issue, type ParsedValues, UNASSIGNED_SUPPLIER, type ValidationContext, effectiveKey, validateRow } from "./validate";

// Publishing (docs/IMPORTS.md step 6, D-D19). Selected valid/warning rows are grouped by product key and
// each product is written in ONE transaction (product, internal, tiers, pricing, sources, variants, images,
// priceTier, status, audit). Images fetched from URLs are downloaded BEFORE the transaction (through the SSRF
// guard) and deleted again if it rolls back. A product that cannot go active is saved as a draft with the reason
// recorded on its rows.

/** Product image downloads run at most this many at a time (the SSRF-guarded fetches each hold a socket and a buffer). */
const IMAGE_FETCH_CONCURRENCY = 4;

const {
  importRows,
  importBatches,
  importImages,
  products,
  productInternal,
  productQualityTiers: tiers,
  productTierPricing: pricing,
  productSources: sources,
  productVariants: variants,
  productImages: images,
  suppliers,
} = schema;

export type PublishSummary = {
  /** Products created. */
  created: number;
  /** Existing products updated. */
  updated: number;
  /** Of those, how many were saved as draft although "active" was requested. */
  draftedInstead: number;
  /** Rows skipped (product already exists and update-existing is off). */
  skipped: number;
  /** Rows that could not be published (see their issues). */
  failed: number;
  /** Selected rows still waiting. */
  remaining: number;
  done: boolean;
};

type Row = { id: string; rowNumber: number; normalized: NormalizedRow; issues: Issue[] };
type Group = { key: string; rows: Row[] };

export async function publishChunk(admin: AdminSession, raw: unknown): Promise<PublishSummary> {
  const input = parseInput(ImportPublishInput, raw);
  await assertActiveAdmin(db, admin);

  const [batch] = await db.select().from(importBatches).where(eq(importBatches.id, input.batchId));
  if (!batch) throw new DomainError("NOT_FOUND", "Import batch not found.");
  if (batch.status !== "review" && batch.status !== "publishing") throw new DomainError("CONFLICT", "This import is not open for publishing.");
  if (batch.status === "review") {
    await db.update(importBatches).set({ status: "publishing" }).where(eq(importBatches.id, batch.id));
  }

  const pending = await db
    .select({ id: importRows.id, rowNumber: importRows.rowNumber, normalized: importRows.normalized, issues: importRows.issues })
    .from(importRows)
    .where(and(eq(importRows.batchId, batch.id), eq(importRows.selected, true), inArray(importRows.status, ["valid", "warning"])))
    .orderBy(asc(importRows.rowNumber));

  const groups = new Map<string, Group>();
  for (const r of pending) {
    const normalized = (r.normalized ?? {}) as NormalizedRow;
    const key = effectiveKey(normalized);
    const g = groups.get(key) ?? { key, rows: [] };
    g.rows.push({ id: r.id, rowNumber: r.rowNumber, normalized, issues: (r.issues ?? []) as Issue[] });
    groups.set(key, g);
  }
  const chunk: Group[] = [];
  let count = 0;
  for (const g of groups.values()) {
    if (chunk.length > 0 && count >= input.limit) break;
    chunk.push(g);
    count += g.rows.length;
  }

  const summary: PublishSummary = { created: 0, updated: 0, draftedInstead: 0, skipped: 0, failed: 0, remaining: 0, done: false };
  if (chunk.length > 0) {
    const loaded = await loadContext(db, batch.id, chunk.flatMap((g) => g.rows.map((r) => r.normalized)));
    for (const group of chunk) {
      const r = await publishGroup(admin, batch.id, group, loaded.ctx, loaded.settings, input.status, input.updateExisting);
      summary.created += r.created;
      summary.updated += r.updated;
      summary.draftedInstead += r.draftedInstead;
      summary.skipped += r.skipped;
      summary.failed += r.failed;
    }
  }

  const [rem] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(importRows)
    .where(and(eq(importRows.batchId, batch.id), eq(importRows.selected, true), inArray(importRows.status, ["valid", "warning"])));
  summary.remaining = rem?.n ?? 0;
  summary.done = summary.remaining === 0;
  if (summary.done) await finishBatch(admin, batch.id);
  return summary;
}

/** completed when nothing is left to review (no valid/warning/error rows); otherwise back to review. */
async function finishBatch(admin: AdminSession, batchId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const counts = await tx
      .select({ status: importRows.status, n: sql<number>`count(*)::int` })
      .from(importRows)
      .where(eq(importRows.batchId, batchId))
      .groupBy(importRows.status);
    const by = Object.fromEntries(counts.map((c) => [c.status, c.n]));
    const open = (by.valid ?? 0) + (by.warning ?? 0) + (by.error ?? 0);
    await tx
      .update(importBatches)
      .set(open === 0 ? { status: "completed", completedAt: new Date() } : { status: "review" })
      .where(eq(importBatches.id, batchId));
    await writeAudit(tx, admin, { action: open === 0 ? "import.complete" : "import.publish_pause", entityType: "import_batch", entityId: batchId, after: by });
  });
}

type GroupResult = { created: number; updated: number; draftedInstead: number; skipped: number; failed: number };

const none = (): GroupResult => ({ created: 0, updated: 0, draftedInstead: 0, skipped: 0, failed: 0 });

async function publishGroup(
  admin: AdminSession,
  batchId: string,
  group: Group,
  ctx: ValidationContext,
  settings: SettingsVersion,
  requested: "draft" | "active",
  updateExisting: boolean,
): Promise<GroupResult> {
  // Re-validate against the current database state; rows that no longer pass are marked, not published.
  const checked = group.rows.map((r) => ({ row: r, ...validateRow(r.normalized, ctx) }));
  const usable = checked.filter((c) => !c.issues.some((i) => i.severity === "error"));
  for (const c of checked) {
    if (c.issues.some((i) => i.severity === "error")) await markRow(c.row.id, "error", c.issues, false);
  }
  if (usable.length === 0) return { ...none(), failed: checked.length };

  const first = usable[0]!;
  const slug = first.values.slug;
  const [existing] = await db.select({ id: products.id }).from(products).where(eq(products.slug, slug));
  if (existing && !updateExisting) {
    for (const c of usable) {
      await markRow(c.row.id, "skipped", [...c.issues, { field: "product_name", severity: "warning", message: `Skipped: "${slug}" already exists and "update existing" was off.` }], false);
    }
    return { ...none(), skipped: usable.length, failed: checked.length - usable.length };
  }

  // Image refs, in order, de-duplicated across the group's rows; each remembers the first row that named it, so a
  // colourway product (D-D38) can tie the photo to that row's tier.
  const refs: ParsedValues["images"] = [];
  const refRow = new Map<ParsedValues["images"][number], string>();
  const seen = new Set<string>();
  for (const c of usable) {
    for (const ref of c.values.images) {
      const k = ref.kind === "url" ? `u:${ref.url}` : `f:${ref.name.toLowerCase()}`;
      if (!seen.has(k)) {
        seen.add(k);
        refs.push(ref);
        refRow.set(ref, c.row.id);
      }
    }
  }
  let skipImages = false;
  // A colourway product may gain colours later: photos of colours that have none yet are still added (D-D38).
  if (existing && first.values.optionAxis !== "colour") {
    const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(images).where(eq(images.productId, existing.id));
    skipImages = (n?.n ?? 0) > 0; // updates never add images to a product that already has some
  }

  const extra: Issue[] = [];
  const fetched = new Map<string, StoredImage>();
  if (!skipImages) {
    const urls = refs.filter((r): r is { kind: "url"; url: string } => r.kind === "url");
    await mapWithConcurrency(urls, IMAGE_FETCH_CONCURRENCY, async (r) => {
      try {
        fetched.set(r.url, await fetchAndStoreImage(r.url));
      } catch (e) {
        extra.push({ field: "image_refs", severity: "warning", message: `Image not imported (${describeImageFailure(e)}).` });
      }
    });
  }

  const claimedElsewhere: string[] = [];
  try {
    const outcome = await db.transaction(async (tx) => {
      await assertActiveAdmin(tx, admin);
      // Lock the rows and drop any a concurrent publish already handled.
      const locked = await tx
        .select({ id: importRows.id, status: importRows.status, selected: importRows.selected })
        .from(importRows)
        .where(inArray(importRows.id, usable.map((c) => c.row.id)))
        .for("update");
      const live = new Set(locked.filter((l) => l.selected && (l.status === "valid" || l.status === "warning")).map((l) => l.id));
      const rows = usable.filter((c) => live.has(c.row.id));
      if (rows.length === 0) return null;

      const lead = rows[0]!;
      const v0 = lead.values;
      const n0 = lead.row.normalized;
      const weightG = rows.map((r) => r.values.weightG).find((w) => w !== null) ?? null;
      const [found] = await tx.select().from(products).where(eq(products.slug, slug)).for("update");
      if (found && !updateExisting) throw new DomainError("CONFLICT", `"${slug}" was created while publishing.`);

      let productId: string;
      let beforeSnapshot: unknown = null;
      let previousStatus = "draft";
      let attestationCleared = false;
      if (!found) {
        const [p] = await tx
          .insert(products)
          .values({
            slug,
            name: v0.name,
            description: v0.description,
            categoryId: v0.categoryId!,
            audience: v0.audience,
            brand: v0.brand,
            isVerifiedQuality: v0.verified,
            optionAxis: v0.optionAxis,
            status: "draft",
          })
          .returning({ id: products.id });
        productId = p!.id;
        await tx.insert(productInternal).values({ productId, estimatedWeightG: weightG, bulkClass: v0.bulkClass });
      } else {
        productId = found.id;
        previousStatus = found.status;
        const [internal] = await tx.select().from(productInternal).where(eq(productInternal.productId, productId));
        beforeSnapshot = {
          product: { name: found.name, slug: found.slug, categoryId: found.categoryId, brand: found.brand, status: found.status },
          internal: internal ? { estimatedWeightG: internal.estimatedWeightG, bulkClass: internal.bulkClass } : null,
          tiers: await financials(tx, productId),
        };
        const brand = v0.brand ?? found.brand;
        const brandChanged = (found.brand ?? null) !== (brand ?? null);
        attestationCleared = brandChanged;
        await tx
          .update(products)
          .set({
            name: v0.name,
            categoryId: v0.categoryId!,
            description: n0.description ? v0.description : found.description,
            audience: n0.audience ? v0.audience : found.audience,
            brand,
            isVerifiedQuality: n0.verified ? v0.verified : found.isVerifiedQuality,
            optionAxis: n0.option_axis ? v0.optionAxis : found.optionAxis,
            // A live product whose brand changes loses its attestation and goes back to draft (D-D16).
            ...(brandChanged && brand && found.status === "active" ? { status: "draft" } : {}),
            updatedAt: new Date(),
          })
          .where(eq(products.id, productId));
        if (internal) {
          await tx
            .update(productInternal)
            .set({
              estimatedWeightG: weightG ?? internal.estimatedWeightG,
              bulkClass: n0.bulk_class ? v0.bulkClass : internal.bulkClass,
              ...(brandChanged ? { brandAttestedAt: null, brandAttestedBy: null } : {}),
              updatedAt: new Date(),
            })
            .where(eq(productInternal.productId, productId));
        } else {
          await tx.insert(productInternal).values({ productId, estimatedWeightG: weightG, bulkClass: v0.bulkClass });
        }
      }

      // Tiers, pricing and the primary source, one per row.
      const [{ maxSort }] = await tx
        .select({ maxSort: sql<number>`coalesce(max(${tiers.sortOrder}), -1)::int` })
        .from(tiers)
        .where(eq(tiers.productId, productId));
      let nextSort = maxSort! + 1;
      const tierOfRow = new Map<string, string>();
      for (const c of rows) {
        const v = c.values;
        const supplierId = await ensureSupplier(tx, admin, v);
        const override = c.preview?.overridden ? v.overrideCents : null;
        const pricingValues = {
          valueTier: v.valueTier,
          comparableRetailCents: v.comparableCents,
          manualOverridePriceCents: override,
          overrideReason: override === null ? null : "Set by catalogue import",
        };
        const sourceValues = {
          supplierId,
          role: "primary" as const,
          sourceUrl: v.sourceUrl,
          platform: v.platform,
          costFen: v.costFen!,
          estimatedDomesticFen: v.domesticFen,
          active: true,
          lastCheckedAt: new Date(),
        };
        const [tierRow] = await tx
          .select({ id: tiers.id })
          .from(tiers)
          .where(and(eq(tiers.productId, productId), eq(tiers.code, v.tierCode)));
        let tierId: string;
        if (tierRow) {
          tierId = tierRow.id;
          await tx.update(tiers).set({ displayName: v.tierName, isCustomerFacing: v.customerFacing, active: true, updatedAt: new Date() }).where(eq(tiers.id, tierId));
          await tx.update(pricing).set({ ...pricingValues, updatedAt: new Date() }).where(eq(pricing.tierId, tierId));
          const [primary] = await tx
            .select({ id: sources.id })
            .from(sources)
            .where(and(eq(sources.tierId, tierId), eq(sources.role, "primary"), eq(sources.active, true)));
          if (primary) await tx.update(sources).set({ ...sourceValues, updatedAt: new Date() }).where(eq(sources.id, primary.id));
          else await tx.insert(sources).values({ tierId, ...sourceValues });
        } else {
          const [t] = await tx
            .insert(tiers)
            .values({ productId, code: v.tierCode, displayName: v.tierName, isCustomerFacing: v.customerFacing, sortOrder: nextSort++ })
            .returning({ id: tiers.id });
          tierId = t!.id;
          await tx.insert(pricing).values({ tierId, ...pricingValues });
          await tx.insert(sources).values({ tierId, ...sourceValues });
        }
        await priceTier(tierId, { executor: tx, settings });
        tierOfRow.set(c.row.id, tierId);
      }

      // Variants: size x colour per row, merged; existing combinations are kept.
      const have = new Map<string, true>();
      const existingVariants = await tx.select({ size: variants.size, colour: variants.colour, sortOrder: variants.sortOrder }).from(variants).where(eq(variants.productId, productId));
      let vSort = existingVariants.reduce((m, x) => Math.max(m, x.sortOrder), -1) + 1;
      for (const x of existingVariants) have.set(`${(x.size ?? "").toLowerCase()}|${(x.colour ?? "").toLowerCase()}`, true);
      for (const c of rows) {
        const sizes: (string | null)[] = c.values.sizes.length ? c.values.sizes : [null];
        const colours: (string | null)[] = c.values.colours.length ? c.values.colours : [null];
        for (const size of sizes) {
          for (const colour of colours) {
            if (size === null && colour === null) continue;
            const k = `${(size ?? "").toLowerCase()}|${(colour ?? "").toLowerCase()}`;
            if (have.has(k)) continue;
            have.set(k, true);
            await tx.insert(variants).values({ productId, size, colour, availability: c.values.availability, sortOrder: vSort++ });
          }
        }
      }

      // Images in reference order: URL downloads are already stored; uploaded files are claimed for this product.
      let imageSort = 0;
      const attached: string[] = [];
      if (!skipImages) {
        const [{ n }] = await tx.select({ n: sql<number>`coalesce(max(${images.sortOrder}), -1) + 1` }).from(images).where(eq(images.productId, productId));
        imageSort = Number(n);
        // Colourway product: tiers that already have photos keep them (an update never adds to an existing gallery).
        const tiersWithPhotos = new Set(
          (await tx.select({ tierId: images.tierId }).from(images).where(eq(images.productId, productId))).map((i) => i.tierId).filter((t): t is string => t !== null),
        );
        for (const ref of refs) {
          const ownerTier = tierOfRow.get(refRow.get(ref) ?? "");
          if (v0.optionAxis === "colour" && (!ownerTier || tiersWithPhotos.has(ownerTier))) continue;
          let stored: { key: string; width: number; height: number } | undefined;
          if (ref.kind === "url") stored = fetched.get(ref.url);
          else {
            const [claim] = await tx
              .update(importImages)
              .set({ productId })
              .where(and(eq(importImages.batchId, batchId), eq(importImages.fileKey, ref.name.toLowerCase()), sql`${importImages.productId} is null`))
              .returning({ key: importImages.storageKey, width: importImages.width, height: importImages.height });
            if (claim) stored = { key: claim.key, width: claim.width, height: claim.height };
            else claimedElsewhere.push(ref.name);
          }
          if (!stored) continue;
          const owner = refRow.get(ref);
          const tierId = v0.optionAxis === "colour" && owner ? (tierOfRow.get(owner) ?? null) : null;
          const tierName = tierId ? rows.find((r) => r.row.id === owner)?.values.tierName : undefined;
          const alt = (tierName ? `${v0.name} – ${tierName}` : v0.name).slice(0, 200);
          await tx.insert(images).values({ productId, storageKey: stored.key, alt, width: stored.width, height: stored.height, sortOrder: imageSort++, tierId });
          attached.push(stored.key);
        }
      }

      await recomputeProductLogistics(productId, { executor: tx, settings });

      // Status: draft unless active was requested AND every publish rule passes (D-21 attestation included).
      const [cur] = await tx.select({ status: products.status, publishedAt: products.publishedAt }).from(products).where(eq(products.id, productId));
      let finalStatus = cur!.status;
      let draftedInstead = false;
      const reasons: string[] = [];
      if (requested === "active" && finalStatus !== "active") {
        const problems = await publishIssues(tx, productId);
        if (problems.length === 0) {
          finalStatus = "active";
          await tx.update(products).set({ status: "active", publishedAt: cur!.publishedAt ?? new Date(), updatedAt: new Date() }).where(eq(products.id, productId));
        } else {
          draftedInstead = true;
          reasons.push(...problems.map((p) => p.message));
        }
      }
      if (found && attestationCleared && previousStatus === "active" && finalStatus === "draft" && requested === "draft") {
        reasons.push("The brand changed, so the product went back to draft until it is re-attested.");
      }

      const afterTiers = await financials(tx, productId);
      await writeAudit(tx, admin, {
        action: found ? "import.product_update" : "import.product_create",
        entityType: "product",
        entityId: productId,
        before: beforeSnapshot,
        after: { batchId, rows: rows.map((r) => r.row.rowNumber), requestedStatus: requested, status: finalStatus, tiers: afterTiers, imagesAttached: attached.length },
      });

      // Row bookkeeping inside the same transaction.
      const note: Issue[] = [
        ...extra,
        ...claimedElsewhere.map((name) => ({ field: "image_refs", severity: "warning" as const, message: `Image "${name}" was already used by another product.` })),
        ...(reasons.length ? [{ field: "status", severity: "warning" as const, message: `Saved as draft: ${reasons.join(" ")}` }] : []),
        ...(skipImages && refs.length ? [{ field: "image_refs", severity: "warning" as const, message: "The product already has images; none were added." }] : []),
      ];
      for (const c of rows) {
        await tx
          .update(importRows)
          .set({ status: "published", selected: false, productId, issues: [...c.issues, ...note] })
          .where(eq(importRows.id, c.row.id));
      }
      return { created: !found, draftedInstead, rows: rows.length };
    });

    if (outcome === null) {
      // Everything was handled concurrently; the images we downloaded have no home.
      await Promise.allSettled([...fetched.values()].map((s) => deleteStoredImage(s.key)));
      return none();
    }
    return {
      created: outcome.created ? 1 : 0,
      updated: outcome.created ? 0 : 1,
      draftedInstead: outcome.draftedInstead ? 1 : 0,
      skipped: 0,
      failed: checked.length - usable.length,
    };
  } catch (e) {
    await Promise.allSettled([...fetched.values()].map((s) => deleteStoredImage(s.key)));
    const known = e instanceof DomainError || e instanceof InputError || ["23505", "23514", "23503"].includes(pgErrorCode(e) ?? "");
    if (!known || (e instanceof DomainError && e.code === "UNAUTHORIZED")) throw e;
    const message = e instanceof DomainError || e instanceof InputError ? e.message : "The database rejected this product.";
    logger.warn("import publish failed for a product", { name: e instanceof Error ? e.name : "unknown", code: pgErrorCode(e) });
    for (const c of usable) {
      await markRow(c.row.id, "error", [...c.issues, { field: "product_name", severity: "error", message: `Publish failed: ${message}` }], false);
    }
    return { ...none(), failed: checked.length };
  }
}

async function markRow(id: string, status: "error" | "skipped", issues: Issue[], selected: boolean): Promise<void> {
  await db.update(importRows).set({ status, selected, issues }).where(eq(importRows.id, id));
}

/** The supplier id for a row: matched, else created (flagged by the admin, or the "Unassigned" placeholder). */
async function ensureSupplier(tx: Executor, admin: AdminSession, v: ParsedValues): Promise<string> {
  if (v.supplierId) {
    const [s] = await tx.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.id, v.supplierId));
    if (s) return s.id;
  }
  const [byName] = await tx
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(and(sql`lower(btrim(${suppliers.name})) = ${v.supplierName.trim().toLowerCase()}`, sql`${suppliers.archivedAt} is null`))
    .limit(1);
  if (byName) return byName.id;
  if (!v.createSupplier && v.supplierName !== UNASSIGNED_SUPPLIER) throw new InputError(`Supplier "${v.supplierName}" does not exist.`);
  const [created] = await tx
    .insert(suppliers)
    .values({ name: v.supplierName, platform: v.platform, notes: v.supplierName === UNASSIGNED_SUPPLIER ? "Placeholder created by catalogue import." : "Created by catalogue import." })
    .returning({ id: suppliers.id });
  await writeAudit(tx, admin, { action: "supplier.create", entityType: "supplier", entityId: created!.id, after: { name: v.supplierName, platform: v.platform, via: "import" } });
  return created!.id;
}

/** Tier financials for audit before/after (cost, domestic, override, price). */
async function financials(ex: Executor, productId: string) {
  const rows = await ex
    .select({
      code: tiers.code,
      priceCents: tiers.currentPriceCents,
      overrideCents: pricing.manualOverridePriceCents,
      recommendedCents: pricing.recommendedPriceCents,
      costFen: sources.costFen,
      domesticFen: sources.estimatedDomesticFen,
      supplierId: sources.supplierId,
    })
    .from(tiers)
    .innerJoin(pricing, eq(pricing.tierId, tiers.id))
    .leftJoin(sources, and(eq(sources.tierId, tiers.id), eq(sources.role, "primary"), eq(sources.active, true)))
    .where(eq(tiers.productId, productId))
    .orderBy(asc(tiers.sortOrder));
  return rows;
}

