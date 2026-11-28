import "server-only";
import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import type { ValueTier } from "@/contracts/enums";
import {
  AttestBrandInput,
  GenerateVariantsInput,
  ProductImageAttachInput,
  ProductInput,
  ProductStatusInput,
  SourceInput,
  TierInput,
  VariantUpdateInput,
} from "@/contracts/inputs";
import { cents } from "@/contracts/money";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { savingsIndicator, standaloneEstimate } from "@/domain";
import {
  BulkStatusInput,
  DeactivateSourceInput,
  EnginePreviewInput,
  ImageAltInput,
  ImageDeleteInput,
  CoverImageInput,
  ImageReorderInput,
  TierLeadInput,
  TierRenameInput,
  ProductListFilter,
} from "./catalogue-inputs";
import { coverOrder, leadTierOrder } from "./cover-order";
import {
  assertActiveAdmin,
  cadTextToCents,
  cnyTextToFen,
  InputError,
  isUniqueViolation,
  parseInput,
  writeAudit,
} from "./common";
import {
  type Executor,
  loadSettingsVersion,
  priceTier,
  recomputeProductLogistics,
  resolveProductWeight,
  runTierEngine,
} from "./pricing";
import { deleteProductImageFiles, takePendingUpload } from "./uploads";

const {
  products,
  productInternal,
  productQualityTiers: tiers,
  productTierPricing: pricing,
  productSources: sources,
  productVariants: variants,
  productImages: images,
  categories,
  orderItems,
} = schema;

export const ADMIN_PAGE_SIZE = 50;

// ── Publish rules ────────────────────────────────────────────────────────────

export type PublishIssueCode = "NO_PRICED_TIER" | "NO_IMAGE" | "WEIGHT_MISSING" | "BRAND_NOT_ATTESTED";
export type PublishIssue = { code: PublishIssueCode; message: string };

/** Everything that must be true before a product can be active (IMPLEMENTATION_PLAN M3 AC1, D-21). */
export async function publishIssues(ex: Executor, productId: string): Promise<PublishIssue[]> {
  const [p] = await ex
    .select({ brand: products.brand, standalone: products.standaloneLogisticsCents })
    .from(products)
    .where(eq(products.id, productId));
  if (!p) throw new DomainError("NOT_FOUND", "Product not found.");
  const issues: PublishIssue[] = [];

  const [priced] = await ex
    .select({ n: sql<number>`count(*)::int` })
    .from(tiers)
    .where(and(eq(tiers.productId, productId), eq(tiers.active, true), sql`${tiers.currentPriceCents} is not null`));
  if (!priced || priced.n === 0) {
    issues.push({ code: "NO_PRICED_TIER", message: "Add an active quality tier with a primary supplier source so it can be priced." });
  }
  const [imgs] = await ex.select({ n: sql<number>`count(*)::int` }).from(images).where(eq(images.productId, productId));
  if (!imgs || imgs.n === 0) issues.push({ code: "NO_IMAGE", message: "Add at least one product image." });
  if (p.standalone === null) {
    issues.push({ code: "WEIGHT_MISSING", message: "Set an estimated weight (or a category default weight) so shipping can be estimated." });
  }
  if (p.brand) {
    const [internal] = await ex
      .select({ at: productInternal.brandAttestedAt })
      .from(productInternal)
      .where(eq(productInternal.productId, productId));
    if (!internal?.at) {
      issues.push({ code: "BRAND_NOT_ATTESTED", message: "Branded products need the legitimate-goods attestation before they can go live." });
    }
  }
  return issues;
}

const issuesMessage = (issues: PublishIssue[]) => issues.map((i) => i.message).join(" ");

// ── List ─────────────────────────────────────────────────────────────────────

export type AdminProductRow = {
  id: string;
  name: string;
  slug: string;
  status: string;
  categoryName: string;
  isVerifiedQuality: boolean;
  brand: string | null;
  tierCount: number;
  fromPriceCents: number | null;
  imageCount: number;
  hasWeight: boolean;
  updatedAt: Date;
};

export async function listProductsAdmin(rawFilter: unknown): Promise<{ items: AdminProductRow[]; total: number; page: number; pageSize: number }> {
  const f = parseInput(ProductListFilter, rawFilter);
  const where: SQL[] = [sql`true`];
  if (f.q) {
    const like = `%${f.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    where.push(sql`(p.name ilike ${like} or p.slug ilike ${like} or p.brand ilike ${like})`);
  }
  if (f.status) where.push(sql`p.status = ${f.status}`);
  if (f.categoryId) where.push(sql`(p.category_id = ${f.categoryId} or c.parent_id = ${f.categoryId})`);
  if (f.verified) where.push(sql`p.is_verified_quality`);
  if (f.missing === "weight") where.push(sql`p.standalone_logistics_cents is null`);
  if (f.missing === "image") where.push(sql`not exists (select 1 from product_images i where i.product_id = p.id)`);
  if (f.missing === "price") {
    where.push(sql`not exists (select 1 from product_quality_tiers t where t.product_id = p.id and t.active and t.current_price_cents is not null)`);
  }
  const whereSql = sql.join(where, sql` and `);
  const from = sql`from products p join categories c on c.id = p.category_id`;

  const [count] = await db.execute<{ n: number }>(sql`select count(*)::int as n ${from} where ${whereSql}`);
  const rows = await db.execute<{
    id: string; name: string; slug: string; status: string; category_name: string; is_verified_quality: boolean;
    brand: string | null; tier_count: number; from_price: number | null; image_count: number; has_weight: boolean; updated_at: Date | string;
  }>(sql`
    select p.id, p.name, p.slug, p.status, c.name as category_name, p.is_verified_quality, p.brand,
      (select count(*)::int from product_quality_tiers t where t.product_id = p.id and t.active) as tier_count,
      (select min(t.current_price_cents)::int from product_quality_tiers t where t.product_id = p.id and t.active) as from_price,
      (select count(*)::int from product_images i where i.product_id = p.id) as image_count,
      (p.standalone_logistics_cents is not null) as has_weight,
      p.updated_at
    ${from} where ${whereSql}
    order by p.updated_at desc, p.id
    limit ${ADMIN_PAGE_SIZE} offset ${(f.page - 1) * ADMIN_PAGE_SIZE}`);
  return {
    items: Array.from(rows).map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      status: r.status,
      categoryName: r.category_name,
      isVerifiedQuality: r.is_verified_quality,
      brand: r.brand,
      tierCount: r.tier_count,
      fromPriceCents: r.from_price,
      imageCount: r.image_count,
      hasWeight: r.has_weight,
      updatedAt: new Date(r.updated_at),
    })),
    total: count?.n ?? 0,
    page: f.page,
    pageSize: ADMIN_PAGE_SIZE,
  };
}

// ── Detail ───────────────────────────────────────────────────────────────────

export type AdminSource = typeof sources.$inferSelect & { supplierName: string };
export type AdminTier = {
  tier: typeof tiers.$inferSelect;
  pricing: typeof pricing.$inferSelect;
  sources: AdminSource[];
  /** Engine acquisition cost from the active primary source (what the live price panel shows); null without one. */
  acquisitionCents: number | null;
};

export async function getProductAdmin(id: string) {
  const [product] = await db.select().from(products).where(eq(products.id, id));
  if (!product) return null;
  const [internal] = await db.select().from(productInternal).where(eq(productInternal.productId, id));
  const tierRows = await db
    .select({ tier: tiers, pricing })
    .from(tiers)
    .innerJoin(pricing, eq(pricing.tierId, tiers.id))
    .where(eq(tiers.productId, id))
    .orderBy(asc(tiers.sortOrder), asc(tiers.createdAt));
  const sourceRows = tierRows.length
    ? await db
        .select({ source: sources, supplierName: schema.suppliers.name })
        .from(sources)
        .innerJoin(schema.suppliers, eq(schema.suppliers.id, sources.supplierId))
        .where(inArray(sources.tierId, tierRows.map((t) => t.tier.id)))
        .orderBy(asc(sources.role), desc(sources.active), asc(sources.createdAt))
    : [];
  const [variantRows, imageRows, issues, settings] = await Promise.all([
    db.select().from(variants).where(eq(variants.productId, id)).orderBy(asc(variants.sortOrder), asc(variants.createdAt)),
    db.select().from(images).where(eq(images.productId, id)).orderBy(asc(images.sortOrder), asc(images.createdAt), asc(images.id)),
    publishIssues(db, id),
    loadSettingsVersion(db),
  ]);
  const adminTiers: AdminTier[] = tierRows.map((t) => {
    const tierSources = sourceRows.filter((s) => s.source.tierId === t.tier.id).map((s) => ({ ...s.source, supplierName: s.supplierName }));
    const primary = tierSources.find((s) => s.role === "primary" && s.active);
    const acquisitionCents = primary
      ? (runTierEngine(
          { valueTier: t.pricing.valueTier as ValueTier, override: t.pricing.manualOverridePriceCents, costFen: primary.costFen, domesticFen: primary.estimatedDomesticFen },
          settings.data,
        ).recommended.acquisitionCents as number)
      : null;
    return { ...t, sources: tierSources, acquisitionCents };
  });
  return {
    product,
    internal: internal ?? null,
    tiers: adminTiers,
    variants: variantRows,
    images: imageRows,
    publishIssues: issues,
    fxRate: settings.data.fx.internalCnyToCad,
    settingsVersionId: settings.id,
  };
}

// ── Product create / update ──────────────────────────────────────────────────

export async function saveProduct(admin: AdminSession, raw: unknown): Promise<{ id: string; unpublished: boolean }> {
  const input = parseInput(ProductInput, raw);
  const values = {
    name: input.name,
    slug: input.slug,
    description: input.description ?? "",
    categoryId: input.categoryId,
    audience: input.audience,
    brand: input.brand ?? null,
    isVerifiedQuality: input.isVerifiedQuality,
  };
  const internalValues = {
    estimatedWeightG: input.internal.estimatedWeightG,
    bulkClass: input.internal.bulkClass,
    shippingClass: input.internal.shippingClass,
    boxRemoval: input.internal.boxRemoval,
    notes: input.internal.notes ?? null,
  };
  try {
    return await db.transaction(async (tx) => {
      await assertActiveAdmin(tx, admin);
      const [cat] = await tx.select({ active: categories.active }).from(categories).where(eq(categories.id, input.categoryId));
      if (!cat) throw new InputError("Choose a category.", { categoryId: ["Choose a category."] });

      if (!input.id) {
        const [row] = await tx.insert(products).values({ ...values, status: "draft" }).returning({ id: products.id });
        const id = row!.id;
        await tx.insert(productInternal).values({ productId: id, ...internalValues });
        // D-27: every product has at least one tier; start with the hidden default tier.
        const [tier] = await tx
          .insert(tiers)
          .values({ productId: id, code: "default", displayName: "Standard", isCustomerFacing: false, sortOrder: 0 })
          .returning({ id: tiers.id });
        await tx.insert(pricing).values({ tierId: tier!.id, valueTier: "standard" });
        await recomputeProductLogistics(id, { executor: tx });
        await writeAudit(tx, admin, { action: "product.create", entityType: "product", entityId: id, after: { ...values, internal: internalValues } });
        return { id, unpublished: false };
      }

      const id = input.id;
      const [before] = await tx.select().from(products).where(eq(products.id, id));
      if (!before) throw new DomainError("NOT_FOUND", "Product not found.");
      const [beforeInternal] = await tx.select().from(productInternal).where(eq(productInternal.productId, id));
      const brandChanged = (before.brand ?? null) !== values.brand;
      // A changed brand invalidates the attestation; a live product with a new brand goes back to draft until re-attested.
      const unpublish = brandChanged && values.brand !== null && before.status === "active";
      await tx
        .update(products)
        .set({ ...values, ...(unpublish ? { status: "draft" } : {}), updatedAt: new Date() })
        .where(eq(products.id, id));
      await tx
        .update(productInternal)
        .set({ ...internalValues, ...(brandChanged ? { brandAttestedAt: null, brandAttestedBy: null } : {}), updatedAt: new Date() })
        .where(eq(productInternal.productId, id));
      await recomputeProductLogistics(id, { executor: tx });
      await writeAudit(tx, admin, {
        action: "product.update",
        entityType: "product",
        entityId: id,
        before: { ...pickPublic(before), internal: pickInternal(beforeInternal) },
        after: { ...values, ...(unpublish ? { status: "draft" } : {}), internal: internalValues },
      });
      return { id, unpublished: unpublish };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new InputError("That slug is already used.", { slug: ["That slug is already used by another product."] });
    throw e;
  }
}

const pickPublic = (p: typeof products.$inferSelect) => ({
  name: p.name,
  slug: p.slug,
  description: p.description,
  categoryId: p.categoryId,
  audience: p.audience,
  brand: p.brand,
  isVerifiedQuality: p.isVerifiedQuality,
  status: p.status,
});
const pickInternal = (i: typeof productInternal.$inferSelect | undefined) =>
  i ? { estimatedWeightG: i.estimatedWeightG, bulkClass: i.bulkClass, shippingClass: i.shippingClass, boxRemoval: i.boxRemoval, notes: i.notes } : null;

/** D-21: the admin confirms the branded goods are legitimate. Required before a branded product goes live. */
export async function attestBrand(admin: AdminSession, raw: unknown): Promise<void> {
  const input = parseInput(AttestBrandInput, raw);
  await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [p] = await tx.select({ brand: products.brand }).from(products).where(eq(products.id, input.productId));
    if (!p) throw new DomainError("NOT_FOUND", "Product not found.");
    if (!p.brand) throw new InputError("This product has no brand to attest.");
    const now = new Date();
    await tx
      .update(productInternal)
      .set({ brandAttestedAt: now, brandAttestedBy: admin.adminId, updatedAt: now })
      .where(eq(productInternal.productId, input.productId));
    await writeAudit(tx, admin, {
      action: "product.attest_brand",
      entityType: "product",
      entityId: input.productId,
      after: { brand: p.brand, attestedAt: now.toISOString() },
    });
  });
}

async function applyStatus(ex: Executor, admin: AdminSession, productId: string, status: string): Promise<void> {
  const [before] = await ex.select({ status: products.status, publishedAt: products.publishedAt }).from(products).where(eq(products.id, productId));
  if (!before) throw new DomainError("NOT_FOUND", "Product not found.");
  if (status === "active") {
    const issues = await publishIssues(ex, productId);
    if (issues.length) throw new DomainError("CONFLICT", `Cannot publish yet. ${issuesMessage(issues)}`);
  }
  await ex
    .update(products)
    .set({
      status,
      publishedAt: status === "active" && !before.publishedAt ? new Date() : before.publishedAt,
      updatedAt: new Date(),
    })
    .where(eq(products.id, productId));
  await writeAudit(ex, admin, {
    action: "product.status",
    entityType: "product",
    entityId: productId,
    before: { status: before.status },
    after: { status },
  });
}

export async function setProductStatus(admin: AdminSession, raw: unknown): Promise<void> {
  const input = parseInput(ProductStatusInput, raw);
  await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    await applyStatus(tx, admin, input.productId, input.status);
  });
}

export type BulkStatusResult = { updated: number; failed: { id: string; name: string; reason: string }[] };

/** Per-product transactions: one product failing a publish rule never blocks the others. */
export async function bulkSetStatus(admin: AdminSession, raw: unknown): Promise<BulkStatusResult> {
  const input = parseInput(BulkStatusInput, raw);
  await assertActiveAdmin(db, admin);
  const result: BulkStatusResult = { updated: 0, failed: [] };
  for (const id of new Set(input.productIds)) {
    try {
      await db.transaction(async (tx) => {
        await assertActiveAdmin(tx, admin);
        await applyStatus(tx, admin, id, input.status);
      });
      result.updated++;
    } catch (e) {
      if (!(e instanceof DomainError) || e.code === "UNAUTHORIZED") throw e;
      const [p] = await db.select({ name: products.name }).from(products).where(eq(products.id, id));
      result.failed.push({ id, name: p?.name ?? id, reason: e.message });
    }
  }
  return result;
}

// ── Variants ─────────────────────────────────────────────────────────────────

/** Sizes x colours; existing combinations are kept, only missing ones are added. */
export async function generateVariants(admin: AdminSession, raw: unknown): Promise<{ created: number }> {
  const input = parseInput(GenerateVariantsInput, raw);
  const dedupe = (xs: string[]) => [...new Map(xs.map((x) => [x.toLowerCase(), x])).values()];
  const sizes: (string | null)[] = input.sizes.length ? dedupe(input.sizes) : [null];
  const colours: (string | null)[] = input.colours.length ? dedupe(input.colours) : [null];
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [p] = await tx.select({ id: products.id }).from(products).where(eq(products.id, input.productId));
    if (!p) throw new DomainError("NOT_FOUND", "Product not found.");
    const existing = await tx.select().from(variants).where(eq(variants.productId, input.productId));
    const key = (s: string | null, c: string | null) => `${(s ?? "").toLowerCase()}|${(c ?? "").toLowerCase()}`;
    const have = new Set(existing.map((v) => key(v.size, v.colour)));
    let sort = existing.reduce((m, v) => Math.max(m, v.sortOrder), -1) + 1;
    let created = 0;
    for (const size of sizes) {
      for (const colour of colours) {
        if (size === null && colour === null) continue;
        if (have.has(key(size, colour))) continue;
        await tx.insert(variants).values({ productId: input.productId, size, colour, sortOrder: sort++ });
        created++;
      }
    }
    await writeAudit(tx, admin, { action: "variant.generate", entityType: "product", entityId: input.productId, after: { sizes, colours, created } });
    return { created };
  });
}

export async function updateVariant(admin: AdminSession, raw: unknown): Promise<void> {
  const input = parseInput(VariantUpdateInput, raw);
  await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [before] = await tx.select().from(variants).where(eq(variants.id, input.id));
    if (!before) throw new DomainError("NOT_FOUND", "Variant not found.");
    const values = { availability: input.availability, weightOverrideG: input.weightOverrideG, sortOrder: input.sortOrder, active: input.active };
    await tx.update(variants).set({ ...values, updatedAt: new Date() }).where(eq(variants.id, input.id));
    await writeAudit(tx, admin, {
      action: "variant.update",
      entityType: "product",
      entityId: before.productId,
      before: { id: before.id, availability: before.availability, weightOverrideG: before.weightOverrideG, sortOrder: before.sortOrder, active: before.active },
      after: { id: input.id, ...values },
    });
  });
}

// ── Tiers and sources (financial fields are audited before/after) ────────────

const financialSnapshot = async (ex: Executor, tierId: string) => {
  const [row] = await ex
    .select({
      valueTier: pricing.valueTier,
      comparableRetailCents: pricing.comparableRetailCents,
      manualOverridePriceCents: pricing.manualOverridePriceCents,
      overrideReason: pricing.overrideReason,
      recommendedPriceCents: pricing.recommendedPriceCents,
      expectedMarginCents: pricing.expectedMarginCents,
      currentPriceCents: tiers.currentPriceCents,
      active: tiers.active,
    })
    .from(tiers)
    .innerJoin(pricing, eq(pricing.tierId, tiers.id))
    .where(eq(tiers.id, tierId));
  const src = await ex
    .select({ id: sources.id, role: sources.role, supplierId: sources.supplierId, costFen: sources.costFen, estimatedDomesticFen: sources.estimatedDomesticFen, active: sources.active })
    .from(sources)
    .where(eq(sources.tierId, tierId));
  return row ? { ...row, sources: src } : null;
};

export async function saveTier(admin: AdminSession, raw: unknown): Promise<{ id: string }> {
  const input = parseInput(TierInput, raw);
  const override = input.pricing.manualOverridePrice === null ? null : cadTextToCents(input.pricing.manualOverridePrice);
  if (override !== null && !input.pricing.overrideReason) {
    throw new InputError("Explain the manual override.", { "pricing.overrideReason": ["A reason is required when you override the price."] });
  }
  try {
    return await db.transaction(async (tx) => {
      await assertActiveAdmin(tx, admin);
      const [p] = await tx.select({ id: products.id }).from(products).where(eq(products.id, input.productId));
      if (!p) throw new DomainError("NOT_FOUND", "Product not found.");
      const tierValues = {
        code: input.code,
        displayName: input.displayName,
        description: input.description ?? "",
        isCustomerFacing: input.isCustomerFacing,
        sortOrder: input.sortOrder,
        active: input.active,
      };
      const pricingValues = {
        valueTier: input.pricing.valueTier,
        comparableRetailCents: input.pricing.comparableRetail === null ? null : cadTextToCents(input.pricing.comparableRetail),
        manualOverridePriceCents: override,
        overrideReason: override === null ? null : (input.pricing.overrideReason ?? null),
      };
      let id: string;
      let before = null;
      if (input.id) {
        const [t] = await tx.select({ productId: tiers.productId }).from(tiers).where(eq(tiers.id, input.id));
        if (!t || t.productId !== input.productId) throw new DomainError("NOT_FOUND", "Tier not found.");
        before = await financialSnapshot(tx, input.id);
        await tx.update(tiers).set({ ...tierValues, updatedAt: new Date() }).where(eq(tiers.id, input.id));
        await tx.update(pricing).set({ ...pricingValues, updatedAt: new Date() }).where(eq(pricing.tierId, input.id));
        id = input.id;
      } else {
        const [row] = await tx.insert(tiers).values({ productId: input.productId, ...tierValues }).returning({ id: tiers.id });
        id = row!.id;
        await tx.insert(pricing).values({ tierId: id, ...pricingValues });
      }
      await priceTier(id, { executor: tx });
      await writeAudit(tx, admin, {
        action: input.id ? "tier.update" : "tier.create",
        entityType: "tier",
        entityId: id,
        before,
        after: { ...tierValues, ...(await financialSnapshot(tx, id)) },
      });
      return { id };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new InputError("That tier code is already used on this product.", { code: ["Already used on this product."] });
    throw e;
  }
}

export async function saveSource(admin: AdminSession, raw: unknown): Promise<{ id: string }> {
  const input = parseInput(SourceInput, raw);
  const costFen = cnyTextToFen(input.costCny);
  const domesticFen = cnyTextToFen(input.estimatedDomesticCny);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [tier] = await tx.select({ id: tiers.id }).from(tiers).where(eq(tiers.id, input.tierId));
    if (!tier) throw new DomainError("NOT_FOUND", "Tier not found.");
    const [supplier] = await tx.select({ id: schema.suppliers.id }).from(schema.suppliers).where(eq(schema.suppliers.id, input.supplierId));
    if (!supplier) throw new InputError("Choose a supplier.", { supplierId: ["Choose a supplier."] });
    const before = await financialSnapshot(tx, input.tierId);

    // Exactly one active primary per tier: promoting a source demotes the current primary to backup.
    if (input.role === "primary" && input.active) {
      await tx
        .update(sources)
        .set({ role: "backup", updatedAt: new Date() })
        .where(and(eq(sources.tierId, input.tierId), eq(sources.role, "primary"), eq(sources.active, true), input.id ? sql`${sources.id} <> ${input.id}` : undefined));
    }
    const values = {
      tierId: input.tierId,
      supplierId: input.supplierId,
      role: input.role,
      sourceUrl: input.sourceUrl || null,
      platform: input.platform,
      costFen,
      estimatedDomesticFen: domesticFen,
      notes: input.notes ?? null,
      active: input.active,
      lastCheckedAt: new Date(),
    };
    let id: string;
    if (input.id) {
      const [s] = await tx.select({ tierId: sources.tierId }).from(sources).where(eq(sources.id, input.id));
      if (!s || s.tierId !== input.tierId) throw new DomainError("NOT_FOUND", "Source not found.");
      await tx.update(sources).set({ ...values, updatedAt: new Date() }).where(eq(sources.id, input.id));
      id = input.id;
    } else {
      const [row] = await tx.insert(sources).values(values).returning({ id: sources.id });
      id = row!.id;
    }
    await priceTier(input.tierId, { executor: tx });
    await writeAudit(tx, admin, {
      action: input.id ? "source.update" : "source.create",
      entityType: "tier",
      entityId: input.tierId,
      before,
      after: await financialSnapshot(tx, input.tierId),
    });
    return { id };
  });
}

/** Sources are deactivated, never deleted, so cost history stays intact. */
export async function deactivateSource(admin: AdminSession, raw: unknown): Promise<void> {
  const input = parseInput(DeactivateSourceInput, raw);
  await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [s] = await tx.select({ tierId: sources.tierId }).from(sources).where(eq(sources.id, input.id));
    if (!s) throw new DomainError("NOT_FOUND", "Source not found.");
    const before = await financialSnapshot(tx, s.tierId);
    await tx.update(sources).set({ active: false, updatedAt: new Date() }).where(eq(sources.id, input.id));
    await priceTier(s.tierId, { executor: tx });
    await writeAudit(tx, admin, { action: "source.deactivate", entityType: "tier", entityId: s.tierId, before, after: await financialSnapshot(tx, s.tierId) });
  });
}

// ── Images ───────────────────────────────────────────────────────────────────

/** Attaches an uploaded (pending) image to a product. The upload id is single-use and expires. */
export async function attachImage(admin: AdminSession, raw: unknown): Promise<{ id: string }> {
  const input = parseInput(ProductImageAttachInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [p] = await tx.select({ id: products.id }).from(products).where(eq(products.id, input.productId));
    if (!p) throw new DomainError("NOT_FOUND", "Product not found.");
    if (input.tierId) {
      const [t] = await tx.select({ productId: tiers.productId }).from(tiers).where(eq(tiers.id, input.tierId));
      if (!t || t.productId !== input.productId) throw new InputError("That tier belongs to a different product.", { tierId: ["Invalid tier."] });
    }
    const upload = await takePendingUpload(tx, input.uploadId);
    const [{ next }] = await tx
      .select({ next: sql<number>`coalesce(max(${images.sortOrder}), -1) + 1` })
      .from(images)
      .where(eq(images.productId, input.productId));
    const [row] = await tx
      .insert(images)
      .values({
        productId: input.productId,
        storageKey: upload.storageKey,
        alt: input.alt,
        width: upload.width,
        height: upload.height,
        sortOrder: next!,
        tierId: input.tierId,
        colour: input.colour ?? null,
      })
      .returning({ id: images.id });
    await writeAudit(tx, admin, { action: "image.attach", entityType: "product", entityId: input.productId, after: { imageId: row!.id, key: upload.storageKey } });
    return { id: row!.id };
  });
}

export async function updateImageAlt(admin: AdminSession, raw: unknown): Promise<void> {
  const input = parseInput(ImageAltInput, raw);
  await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const res = await tx.update(images).set({ alt: input.alt }).where(eq(images.id, input.imageId)).returning({ productId: images.productId });
    if (res.length === 0) throw new DomainError("NOT_FOUND", "Image not found.");
    await writeAudit(tx, admin, { action: "image.alt", entityType: "product", entityId: res[0]!.productId, after: { imageId: input.imageId, alt: input.alt } });
  });
}

export async function reorderImages(admin: AdminSession, raw: unknown): Promise<void> {
  const input = parseInput(ImageReorderInput, raw);
  await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const current = await tx.select({ id: images.id }).from(images).where(eq(images.productId, input.productId));
    const ids = new Set(current.map((c) => c.id));
    if (input.orderedImageIds.length !== ids.size || !input.orderedImageIds.every((i) => ids.has(i))) {
      throw new DomainError("CONFLICT", "The image list changed; reload and try again.");
    }
    await writeSortOrder(tx, "product_images", input.orderedImageIds);
    await writeAudit(tx, admin, { action: "image.reorder", entityType: "product", entityId: input.productId, after: { order: input.orderedImageIds } });
  });
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** sort_order = position, for every id, in one statement (a colourway product can have hundreds of photos). */
async function writeSortOrder(tx: Tx, table: "product_images" | "product_quality_tiers", ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const values = sql.join(
    ids.map((id, i) => sql`(${id}::uuid, ${i}::int)`),
    sql`, `,
  );
  await tx.execute(sql`update ${sql.identifier(table)} as t set sort_order = v.ord from (values ${values}) as v(id, ord) where t.id = v.id`);
}

/**
 * Cover picker (admin product page). "product": the photo becomes the product's first photo (shop card) and, on a
 * colourway product, its colour moves first so the product page opens on it. "tier": the photo becomes its colour's
 * thumbnail (first photo of that colour).
 */
export async function setCoverImage(admin: AdminSession, raw: unknown): Promise<void> {
  const input = parseInput(CoverImageInput, raw);
  await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [product] = await tx.select({ optionAxis: products.optionAxis }).from(products).where(eq(products.id, input.productId)).limit(1);
    if (!product) throw new DomainError("NOT_FOUND", "Product not found.");
    const current = await tx
      .select({ id: images.id, tierId: images.tierId })
      .from(images)
      .where(eq(images.productId, input.productId))
      .orderBy(asc(images.sortOrder), asc(images.createdAt), asc(images.id));
    const img = current.find((i) => i.id === input.imageId);
    if (!img) throw new DomainError("NOT_FOUND", "Image not found.");
    await writeSortOrder(tx, "product_images", coverOrder(current, input.imageId, input.scope));
    let leadTier: string | null = null;
    if (input.scope === "product" && product.optionAxis === "colour" && img.tierId) {
      const tierRows = await tx.select({ id: tiers.id }).from(tiers).where(eq(tiers.productId, input.productId)).orderBy(asc(tiers.sortOrder), asc(tiers.createdAt));
      await writeSortOrder(tx, "product_quality_tiers", leadTierOrder(tierRows.map((t) => t.id), img.tierId));
      leadTier = img.tierId;
    }
    await writeAudit(tx, admin, { action: "image.cover", entityType: "product", entityId: input.productId, after: { imageId: input.imageId, scope: input.scope, leadTier } });
  });
}

export async function deleteImage(admin: AdminSession, raw: unknown): Promise<void> {
  const input = parseInput(ImageDeleteInput, raw);
  const removed = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [img] = await tx.select().from(images).where(eq(images.id, input.imageId));
    if (!img) throw new DomainError("NOT_FOUND", "Image not found.");
    const [p] = await tx.select({ status: products.status }).from(products).where(eq(products.id, img.productId));
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(images).where(eq(images.productId, img.productId));
    if (p?.status === "active" && n <= 1) throw new DomainError("CONFLICT", "A live product needs at least one image. Add another first, or unpublish the product.");
    await tx.delete(images).where(eq(images.id, input.imageId));
    await writeAudit(tx, admin, { action: "image.delete", entityType: "product", entityId: img.productId, before: { imageId: img.id, key: img.storageKey } });
    return img.storageKey;
  });
  // Files go after the commit; a failure here only leaves orphaned objects.
  await deleteProductImageFiles(removed);
}

// ── Live engine panel ────────────────────────────────────────────────────────

/** Engine breakdown for unsaved tier form values, computed server-side with the latest settings version. */
export async function previewEngine(admin: AdminSession, raw: unknown) {
  const input = parseInput(EnginePreviewInput, raw);
  await assertActiveAdmin(db, admin);
  const settings = await loadSettingsVersion(db);
  const override = input.manualOverridePrice === null ? null : cadTextToCents(input.manualOverridePrice);
  const run = runTierEngine(
    { valueTier: input.valueTier, override, costFen: cnyTextToFen(input.costCny), domesticFen: cnyTextToFen(input.domesticCny) },
    settings.data,
  );

  let actual: number | null = null;
  let estimated = input.estimatedWeightG;
  let categoryId = input.categoryId;
  if (input.productId) {
    const [row] = await db
      .select({ actual: productInternal.actualWarehouseWeightG, estimated: productInternal.estimatedWeightG, categoryId: products.categoryId })
      .from(products)
      .leftJoin(productInternal, eq(productInternal.productId, products.id))
      .where(eq(products.id, input.productId));
    if (row) {
      actual = row.actual ?? null;
      estimated = input.estimatedWeightG ?? row.estimated ?? null;
      categoryId = input.categoryId ?? row.categoryId;
    }
  }
  const weight = await resolveProductWeight(db, { actual, estimated, categoryId });
  const standalone = weight.ok ? standaloneEstimate({ unitWeightG: weight.grams, shipping: settings.data.shipping }) : null;
  const savings = standalone
    ? savingsIndicator({
        comparableRetailCents: input.comparableRetail === null ? null : cents(cadTextToCents(input.comparableRetail)),
        effectivePriceCents: cents(run.effectiveCents),
        standaloneLogisticsCents: standalone.estimateCents,
        thresholds: settings.data.pricing.savingsThresholds,
      })
    : null;
  const r = run.recommended;
  return {
    settingsVersionId: settings.id,
    fxRate: settings.data.fx.internalCnyToCad,
    acquisitionCad: r.acquisitionCad as string,
    acquisitionCents: r.acquisitionCents as number,
    minimumProfitCents: r.minimumProfitCents as number,
    markupRate: r.markupRate as string,
    percentageProfitCad: r.percentageProfitCad as string,
    recommendedProfitCad: r.recommendedProfitCad as string,
    rawPriceCad: r.rawPriceCad as string,
    recommendedPriceCents: r.recommendedPriceCents as number,
    effectivePriceCents: run.effectiveCents,
    overridden: run.overridden,
    marginCents: run.evaluated.marginCents as number,
    warnings: run.evaluated.warnings,
    weight: weight.ok ? { grams: weight.grams as number, source: weight.source } : null,
    standaloneLogisticsCents: standalone ? (standalone.estimateCents as number) : null,
    bestValueCombined: standalone?.bestValueCombined ?? false,
    savings: savings
      ? { indicator: savings.indicator, savingsRate: savings.savingsRate as string | null, savingsCents: savings.savingsCents as number | null, estimatedCustomerTotalCents: savings.estimatedCustomerTotalCents as number }
      : null,
  };
}
export type EnginePanel = Awaited<ReturnType<typeof previewEngine>>;

/** Renames one tier (a colour on colourway products) without touching its pricing or sources. */
export async function renameTier(admin: AdminSession, raw: unknown): Promise<void> {
  const input = parseInput(TierRenameInput, raw);
  await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const res = await tx
      .update(tiers)
      .set({ displayName: input.displayName })
      .where(and(eq(tiers.id, input.tierId), eq(tiers.productId, input.productId)))
      .returning({ id: tiers.id });
    if (res.length === 0) throw new DomainError("NOT_FOUND", "Colour not found.");
    await writeAudit(tx, admin, { action: "tier.rename", entityType: "product", entityId: input.productId, after: { tierId: input.tierId, displayName: input.displayName } });
  });
}

/**
 * Deletes a colour (tier) from the admin product page. A tier that was ever ordered stays for order history and is
 * only switched off (hidden from the shop); otherwise it goes with its pricing, sources and its own photos. The last
 * tier cannot go, and a live product keeps at least one active tier and one photo.
 */
export async function deleteTier(admin: AdminSession, raw: unknown): Promise<{ deleted: boolean }> {
  const input = parseInput(TierLeadInput, raw);
  const outcome = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [product] = await tx.select({ status: products.status }).from(products).where(eq(products.id, input.productId)).for("update");
    if (!product) throw new DomainError("NOT_FOUND", "Product not found.");
    const all = await tx.select({ id: tiers.id, active: tiers.active, displayName: tiers.displayName }).from(tiers).where(eq(tiers.productId, input.productId));
    const tier = all.find((t) => t.id === input.tierId);
    if (!tier) throw new DomainError("NOT_FOUND", "Colour not found.");
    if (all.length <= 1) throw new DomainError("CONFLICT", "A product needs at least one colour. Archive the product instead.");
    const live = product.status === "active";
    if (live && tier.active && !all.some((t) => t.id !== tier.id && t.active)) {
      throw new DomainError("CONFLICT", "This is the last colour customers can buy. Unpublish the product first.");
    }
    const [ordered] = await tx.select({ id: orderItems.id }).from(orderItems).where(eq(orderItems.tierId, tier.id)).limit(1);
    if (ordered) {
      await tx.update(tiers).set({ active: false }).where(eq(tiers.id, tier.id));
      await writeAudit(tx, admin, { action: "tier.deactivate", entityType: "product", entityId: input.productId, before: { tierId: tier.id, displayName: tier.displayName } });
      return { deleted: false, keys: [] as string[] };
    }
    const own = await tx.select({ id: images.id, key: images.storageKey }).from(images).where(and(eq(images.productId, input.productId), eq(images.tierId, tier.id)));
    if (live && own.length > 0) {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(images).where(eq(images.productId, input.productId));
      if (n - own.length < 1) throw new DomainError("CONFLICT", "A live product needs at least one image. Add another first, or unpublish the product.");
    }
    if (own.length) await tx.delete(images).where(inArray(images.id, own.map((i) => i.id)));
    // Pricing and sources cascade with the tier.
    await tx.delete(tiers).where(eq(tiers.id, tier.id));
    await writeAudit(tx, admin, {
      action: "tier.delete",
      entityType: "product",
      entityId: input.productId,
      before: { tierId: tier.id, displayName: tier.displayName, images: own.map((i) => i.key) },
    });
    return { deleted: true, keys: own.map((i) => i.key) };
  });
  // Files go after the commit; a failure here only leaves orphaned objects.
  await Promise.allSettled(outcome.keys.map((k) => deleteProductImageFiles(k)));
  return { deleted: outcome.deleted };
}

/** The product page opens on this tier: it moves first, and its first photo (if any) becomes the product cover. */
export async function showTierFirst(admin: AdminSession, raw: unknown): Promise<void> {
  const input = parseInput(TierLeadInput, raw);
  await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const tierRows = await tx.select({ id: tiers.id }).from(tiers).where(eq(tiers.productId, input.productId)).orderBy(asc(tiers.sortOrder), asc(tiers.createdAt));
    if (!tierRows.some((t) => t.id === input.tierId)) throw new DomainError("NOT_FOUND", "Colour not found.");
    await writeSortOrder(tx, "product_quality_tiers", leadTierOrder(tierRows.map((t) => t.id), input.tierId));
    const current = await tx
      .select({ id: images.id, tierId: images.tierId })
      .from(images)
      .where(eq(images.productId, input.productId))
      .orderBy(asc(images.sortOrder), asc(images.createdAt), asc(images.id));
    const first = current.find((i) => i.tierId === input.tierId);
    if (first) await writeSortOrder(tx, "product_images", coverOrder(current, first.id, "product"));
    await writeAudit(tx, admin, { action: "tier.lead", entityType: "product", entityId: input.productId, after: { tierId: input.tierId, coverImageId: first?.id ?? null } });
  });
}
