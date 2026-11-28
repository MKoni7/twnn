import "../support/load-env";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AdminSession } from "@/contracts/admin";
import { fen } from "@/contracts/money";
import { DomainError } from "@/contracts/results";
import { DEFAULT_SETTINGS } from "@/contracts/settings";
import { db, schema } from "@/db/client";
import { recommendedPrice } from "@/domain";
import { authorizeAdminUser } from "@/lib/auth/admin";
import * as q from "@/server/public/catalogue-core";
import { InputError } from "@/server/services/common";
import { loadSettingsVersion } from "@/server/services/pricing";
import * as products from "@/server/services/products";
import { saveCategory } from "@/server/services/categories";
import { saveSupplier, setSupplierArchived, listSuppliers } from "@/server/services/suppliers";
import { applyRepricing, getSettingsVersionWithDiff, previewRepricing, saveSettings, saveShippingRoute } from "@/server/services/settings-admin";
import { storePendingImage } from "@/server/services/uploads";
import { testSql, type TestSql } from "../support/db";

let admin: AdminSession;
let sql: TestSql;
const created = { productIds: [] as string[], supplierIds: [] as string[], categoryIds: [] as string[] };
const SLUG = `zz-admin-test-${randomUUID().slice(0, 8)}`;

async function code<T>(p: Promise<T>): Promise<string> {
  try {
    await p;
    return "OK";
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    if (e instanceof InputError) return "VALIDATION";
    throw e;
  }
}

const png = () => sharp({ create: { width: 900, height: 1125, channels: 3, background: "#889" } }).png().toBuffer();

beforeAll(async () => {
  sql = testSql();
  const [row] = await db.select().from(schema.admins).where(eq(schema.admins.active, true)).limit(1);
  admin = { adminId: row!.id, authUserId: row!.authUserId, email: row!.email, displayName: row!.displayName };
});

afterAll(async () => {
  // Cleanup in FK order (audit_logs and settings_versions are insert-only and stay).
  await sql`delete from order_items where product_id = any(${created.productIds})`;
  await sql`delete from orders where id in (select o.id from orders o where o.customer_id in (select id from customers where email like 'zz-admin-test-%'))`;
  await sql`delete from customers where email like 'zz-admin-test-%'`;
  if (created.productIds.length) await sql`delete from products where id = any(${created.productIds})`;
  if (created.supplierIds.length) await sql`delete from product_sources where supplier_id = any(${created.supplierIds})`;
  if (created.supplierIds.length) await sql`delete from suppliers where id = any(${created.supplierIds})`;
  if (created.categoryIds.length) await sql`delete from categories where id = any(${created.categoryIds})`;
  await sql`delete from shipping_routes where name like 'ZZ Test route%'`;
  await sql.end();
});

describe("service-layer authorization", () => {
  const stranger = (): AdminSession => ({ adminId: randomUUID(), authUserId: randomUUID(), email: "nobody@example.test", displayName: null });
  const supplierInput = { name: "ZZ should not exist", platform: "other", reliability: null, processingSpeedDays: null } as const;

  it("authorizeAdminUser rejects missing and unknown users", async () => {
    expect(await code(authorizeAdminUser(null))).toBe("UNAUTHORIZED");
    expect(await code(authorizeAdminUser(randomUUID()))).toBe("UNAUTHORIZED");
  });

  it("every mutating service rejects a session that is not an active admin, and writes nothing", async () => {
    const s = stranger();
    const bad: (() => Promise<unknown>)[] = [
      () => saveSupplier(s, supplierInput),
      () => saveCategory(s, { parentId: null, name: "ZZ", slug: "zz-nope", defaultWeightG: null, defaultBulkClass: null }),
      () => products.saveProduct(s, { name: "ZZ", slug: "zz-nope", categoryId: randomUUID(), audience: "unisex", internal: { estimatedWeightG: null, bulkClass: "normal" } }),
      () => products.setProductStatus(s, { productId: randomUUID(), status: "active" }),
      () => products.bulkSetStatus(s, { productIds: [randomUUID()], status: "inactive" }),
      () => products.attestBrand(s, { productId: randomUUID(), confirm: true }),
      () => products.generateVariants(s, { productId: randomUUID(), sizes: ["S"], colours: [] }),
      () => products.previewEngine(s, { costCny: "10", domesticCny: "1", valueTier: "basic", manualOverridePrice: null, comparableRetail: null, productId: null, categoryId: null, estimatedWeightG: 300 }),
      () => saveSettings(s, { data: DEFAULT_SETTINGS, note: "nope" }),
      () => applyRepricing(s, { settingsVersionId: 1 }),
      () => saveShippingRoute(s, { name: "ZZ Test route nope", routeClass: "economy" }),
      () => storePendingImage(s, new Uint8Array([1, 2, 3])),
    ];
    for (const run of bad) expect(await code(run())).toBe("UNAUTHORIZED");
    expect((await listSuppliers({ q: "ZZ should not exist" })).length).toBe(0);
  });

  it("an inactive admin row is rejected", async () => {
    const authUserId = randomUUID();
    const [row] = await db.insert(schema.admins).values({ authUserId, email: `zz-inactive-${authUserId.slice(0, 6)}@example.test`, active: false }).returning({ id: schema.admins.id });
    try {
      expect(await code(authorizeAdminUser(authUserId))).toBe("UNAUTHORIZED");
      expect(await code(saveSupplier({ adminId: row!.id, authUserId, email: "x@example.test", displayName: null }, supplierInput))).toBe("UNAUTHORIZED");
    } finally {
      await db.delete(schema.admins).where(eq(schema.admins.id, row!.id));
    }
  });
});

describe("admin catalogue workflow", () => {
  let productId: string;
  let supplierId: string;
  let tierIds: string[] = [];

  const catRow = { slug: "t-shirts" };
  const productInput = (extra: Record<string, unknown> = {}) => ({
    name: "Admin test tee",
    slug: SLUG,
    description: "Plain text description.",
    categoryId: "",
    audience: "unisex",
    isVerifiedQuality: false,
    internal: { estimatedWeightG: 300, bulkClass: "compact", shippingClass: "standard", boxRemoval: false },
    ...extra,
  });
  let categoryId: string;

  it("supplier create / edit / archive with linked product count", async () => {
    const { id } = await saveSupplier(admin, { name: "ZZ Test Supplier", platform: "taobao", reliability: 4, processingSpeedDays: 3, url: "https://example.com/shop" });
    supplierId = id;
    created.supplierIds.push(id);
    await saveSupplier(admin, { id, name: "ZZ Test Supplier", platform: "1688", reliability: 5, processingSpeedDays: 2, notes: "edited" });
    expect((await listSuppliers({ q: "ZZ Test Supplier" }))[0]).toMatchObject({ platform: "1688", reliability: 5, linkedProducts: 0 });
    await setSupplierArchived(admin, { id, archived: true });
    expect((await listSuppliers({ q: "ZZ Test Supplier" })).length).toBe(0);
    expect((await listSuppliers({ q: "ZZ Test Supplier", includeArchived: true })).length).toBe(1);
    await setSupplierArchived(admin, { id, archived: false });
  });

  it("creates a product with a hidden default tier, then 2 tiers, sources, variants and an image", async () => {
    const [cat] = await db.select({ id: schema.categories.id }).from(schema.categories).where(eq(schema.categories.slug, catRow.slug));
    categoryId = cat!.id;
    const res = await products.saveProduct(admin, productInput({ categoryId }));
    productId = res.id;
    created.productIds.push(productId);
    const detail = await products.getProductAdmin(productId);
    expect(detail!.product.status).toBe("draft");
    expect(detail!.tiers).toHaveLength(1);
    expect(detail!.tiers[0]!.tier.isCustomerFacing).toBe(false);

    // Duplicate slug -> field error, not a raw database error.
    expect(await code(products.saveProduct(admin, productInput({ categoryId, name: "Dup" })))).toBe("VALIDATION");

    const first = detail!.tiers[0]!.tier.id;
    await products.saveTier(admin, { id: first, productId, code: "standard", displayName: "Standard", isCustomerFacing: true, sortOrder: 0, active: true, pricing: { valueTier: "standard", comparableRetail: "30.00", manualOverridePrice: null } });
    const second = await products.saveTier(admin, { productId, code: "premium", displayName: "Premium", description: "Heavier cotton", isCustomerFacing: true, sortOrder: 1, active: true, pricing: { valueTier: "strong_value", comparableRetail: null, manualOverridePrice: null } });
    tierIds = [first, second.id];

    await products.saveSource(admin, { tierId: first, supplierId, role: "primary", platform: "taobao", costCny: "52.00", estimatedDomesticCny: "6.00" });
    await products.saveSource(admin, { tierId: second.id, supplierId, role: "primary", platform: "taobao", costCny: "98.00", estimatedDomesticCny: "8.00" });

    expect((await products.generateVariants(admin, { productId, sizes: ["S", "M"], colours: ["Black"] })).created).toBe(2);
    expect((await products.generateVariants(admin, { productId, sizes: ["S", "M", "L"], colours: ["Black"] })).created).toBe(1);
    const variants = (await products.getProductAdmin(productId))!.variants;
    await products.updateVariant(admin, { id: variants[0]!.id, availability: "check_availability", weightOverrideG: 280, sortOrder: 0, active: true });
    expect((await products.getProductAdmin(productId))!.variants[0]!.availability).toBe("check_availability");
    expect((await listSuppliers({ q: "ZZ Test Supplier" }))[0]!.linkedProducts).toBe(1);
  });

  it("prices tiers exactly as the engine does and shows the live panel numbers", async () => {
    const expected = (costFen: number, domesticFen: number, valueTier: "standard" | "strong_value") =>
      recommendedPrice({ costFen: fen(costFen), domesticFen: fen(domesticFen), valueTier, fx: DEFAULT_SETTINGS.fx, pricing: DEFAULT_SETTINGS.pricing }).recommendedPriceCents;
    const detail = (await products.getProductAdmin(productId))!;
    const prices = detail.tiers.map((t) => t.tier.currentPriceCents);
    expect(prices).toEqual([expected(5200, 600, "standard"), expected(9800, 800, "strong_value")]);
    expect(prices).toEqual([1800, 3500]);

    const panel = await products.previewEngine(admin, { costCny: "52.00", domesticCny: "6.00", valueTier: "standard", manualOverridePrice: "19.00", comparableRetail: "30.00", productId, categoryId: null, estimatedWeightG: null });
    expect(panel).toMatchObject({ acquisitionCents: 1421, recommendedPriceCents: 1800, effectivePriceCents: 1900, overridden: true, standaloneLogisticsCents: 1000, bestValueCombined: true });
    expect(panel.warnings).toEqual([]);
    expect(panel.savings?.indicator).toBeDefined();
    const low = await products.previewEngine(admin, { costCny: "52.00", domesticCny: "6.00", valueTier: "standard", manualOverridePrice: "10.00", comparableRetail: null, productId, categoryId: null, estimatedWeightG: null });
    expect(low.warnings).toEqual(["BELOW_MIN_PROFIT", "BELOW_COST"]);
  });

  it("publishing is blocked without an image, then without brand attestation, with clear messages", async () => {
    const noImage = await products.setProductStatus(admin, { productId, status: "active" }).catch((e: unknown) => e);
    expect(noImage).toBeInstanceOf(DomainError);
    expect((noImage as DomainError).code).toBe("CONFLICT");
    expect((noImage as DomainError).message).toMatch(/image/i);
    expect((noImage as DomainError).message).not.toMatch(/check_violation|trigger/i);

    const upload = await storePendingImage(admin, await png());
    expect(upload.key).toMatch(/^product\/[0-9a-f-]{36}$/);
    await products.attachImage(admin, { productId, uploadId: upload.uploadId, alt: "Front view", tierId: null });
    // Single use.
    expect(await code(products.attachImage(admin, { productId, uploadId: upload.uploadId, alt: "again", tierId: null }))).toBe("NOT_FOUND");

    await products.saveProduct(admin, productInput({ id: productId, categoryId, brand: "Acme Genuine" }));
    const notAttested = await products.setProductStatus(admin, { productId, status: "active" }).catch((e: unknown) => e);
    expect((notAttested as DomainError).message).toMatch(/attestation/i);
    const issues = (await products.getProductAdmin(productId))!.publishIssues;
    expect(issues.map((i) => i.code)).toEqual(["BRAND_NOT_ATTESTED"]);

    await products.attestBrand(admin, { productId, confirm: true });
    await products.setProductStatus(admin, { productId, status: "active" });
    expect((await products.getProductAdmin(productId))!.product.status).toBe("active");
  });

  it("changing the brand of a live product unpublishes it until re-attested", async () => {
    const res = await products.saveProduct(admin, productInput({ id: productId, categoryId, brand: "Other Brand" }));
    expect(res.unpublished).toBe(true);
    expect((await products.getProductAdmin(productId))!.product.status).toBe("draft");
    await products.attestBrand(admin, { productId, confirm: true });
    await products.setProductStatus(admin, { productId, status: "active" });
  });

  it("the published product appears in the public list with the engine price", async () => {
    const list = await q.listProducts({ sort: "newest", page: 1, q: "Admin test tee" });
    const card = list.items.find((p) => p.slug === SLUG);
    expect(card?.fromPriceCents).toBe(1800);
    const detail = await q.getProductBySlug(SLUG);
    expect(detail?.tiers.map((t) => t.priceCents)).toEqual([1800, 3500]);
    expect(detail?.standaloneLogisticsCents).toBe(1000);
    expect(detail?.images).toHaveLength(1);
    expect(JSON.stringify(detail)).not.toMatch(/ZZ Test Supplier|costFen|52\.00/);
  });

  it("manual override needs a reason, is preserved, and audit rows record before/after prices", async () => {
    const tier = (reason?: string) => ({
      id: tierIds[0], productId, code: "standard", displayName: "Standard", isCustomerFacing: true, sortOrder: 0, active: true,
      pricing: { valueTier: "standard", comparableRetail: "30.00", manualOverridePrice: "22.00", ...(reason ? { overrideReason: reason } : {}) },
    });
    expect(await code(products.saveTier(admin, tier()))).toBe("VALIDATION");
    await products.saveTier(admin, tier("Matches competitor"));
    const t = (await products.getProductAdmin(productId))!.tiers[0]!;
    expect(t.tier.currentPriceCents).toBe(2200);
    expect(t.pricing.recommendedPriceCents).toBe(1800);
    const audits = await sql<{ before: { currentPriceCents: number } | null; after: { currentPriceCents: number } }[]>`
      select before, after from audit_logs where action = 'tier.update' and entity_id = ${tierIds[0]!} order by created_at desc limit 1`;
    expect(audits[0]!.before?.currentPriceCents).toBe(1800);
    expect(audits[0]!.after.currentPriceCents).toBe(2200);
  });

  it("a promoted primary source demotes the previous one; deactivating keeps history", async () => {
    const other = await saveSupplier(admin, { name: "ZZ Test Supplier 2", platform: "weidian", reliability: 3, processingSpeedDays: 5 });
    created.supplierIds.push(other.id);
    await products.saveSource(admin, { tierId: tierIds[1]!, supplierId: other.id, role: "primary", platform: "weidian", costCny: "70.00", estimatedDomesticCny: "8.00" });
    const t = (await products.getProductAdmin(productId))!.tiers[1]!;
    expect(t.sources.filter((s) => s.role === "primary" && s.active)).toHaveLength(1);
    expect(t.sources.filter((s) => s.role === "backup")).toHaveLength(1);
    expect(t.tier.currentPriceCents).toBeLessThan(3500);
    await products.deactivateSource(admin, { id: t.sources.find((s) => s.role === "backup")!.id });
  });

  it("images can be re-alted, reordered and deleted, but a live product keeps one", async () => {
    const u2 = await storePendingImage(admin, await png());
    await products.attachImage(admin, { productId, uploadId: u2.uploadId, alt: "Back view", tierId: null });
    const imgs = (await products.getProductAdmin(productId))!.images;
    expect(imgs).toHaveLength(2);
    await products.reorderImages(admin, { productId, orderedImageIds: [imgs[1]!.id, imgs[0]!.id] });
    expect((await products.getProductAdmin(productId))!.images[0]!.alt).toBe("Back view");
    await products.updateImageAlt(admin, { imageId: imgs[0]!.id, alt: "Front, edited" });
    await products.deleteImage(admin, { imageId: imgs[1]!.id });
    const left = (await products.getProductAdmin(productId))!.images;
    expect(left).toHaveLength(1);
    expect(await code(products.deleteImage(admin, { imageId: left[0]!.id }))).toBe("CONFLICT");
  });

  it("cover picker: a colour's photo can lead the product (colour first) or become that colour's thumbnail", async () => {
    const before = (await products.getProductAdmin(productId))!;
    const [t0, t1] = [before.tiers[0]!.tier.id, before.tiers[1]!.tier.id];
    await sql`update products set option_axis = 'colour' where id = ${productId}`;
    try {
      const attach = async (alt: string, tierId: string) => {
        const u = await storePendingImage(admin, await png());
        await products.attachImage(admin, { productId, uploadId: u.uploadId, alt, tierId });
      };
      await attach("T1 side", t1);
      await attach("T1 top", t1);
      const imgs = (await products.getProductAdmin(productId))!.images;
      const top = imgs.find((i) => i.alt === "T1 top")!;
      const side = imgs.find((i) => i.alt === "T1 side")!;

      await products.setCoverImage(admin, { productId, imageId: top.id, scope: "tier" });
      let d = (await products.getProductAdmin(productId))!;
      const t1Photos = d.images.filter((i) => i.tierId === t1).map((i) => i.alt);
      expect(t1Photos[0]).toBe("T1 top");
      expect(d.images[0]!.alt).not.toBe("T1 top"); // overall cover unchanged
      expect(d.tiers[0]!.tier.id).toBe(t0);

      await products.setCoverImage(admin, { productId, imageId: side.id, scope: "product" });
      d = (await products.getProductAdmin(productId))!;
      expect(d.images[0]!.alt).toBe("T1 side");
      expect(d.tiers[0]!.tier.id).toBe(t1); // the product page opens on that colour
      expect(d.images.map((i) => i.id).sort()).toEqual(imgs.map((i) => i.id).sort()); // nothing lost
      expect(await code(products.setCoverImage(admin, { productId, imageId: randomUUID(), scope: "product" }))).toBe("NOT_FOUND");
    } finally {
      await sql`update products set option_axis = 'quality' where id = ${productId}`;
    }
  });

  it("colour rows: rename a tier, and show a tier first (moves it first and makes its first photo the cover)", async () => {
    const before = (await products.getProductAdmin(productId))!;
    const last = before.tiers[before.tiers.length - 1]!.tier;
    await products.renameTier(admin, { productId, tierId: last.id, displayName: "Renamed colour" });
    await products.showTierFirst(admin, { productId, tierId: last.id });
    const d = (await products.getProductAdmin(productId))!;
    expect(d.tiers[0]!.tier.id).toBe(last.id);
    expect(d.tiers[0]!.tier.displayName).toBe("Renamed colour");
    const ownFirst = d.images.find((i) => i.tierId === last.id);
    if (ownFirst) expect(d.images[0]!.id).toBe(ownFirst.id);
    expect(await code(products.renameTier(admin, { productId, tierId: randomUUID(), displayName: "x" }))).toBe("NOT_FOUND");
    await products.renameTier(admin, { productId, tierId: last.id, displayName: last.displayName });
  });

  it("colour rows: the trash button deletes a never-ordered colour with its own photos", async () => {
    const [extra] = await sql<{ id: string }[]>`
      insert into product_quality_tiers (product_id, code, display_name, sort_order)
      values (${productId}, ${"trash-" + randomUUID().slice(0, 8)}, 'Trash me', 99) returning id`;
    const key = `products/test-trash-${randomUUID()}`;
    await sql`insert into product_images (product_id, storage_key, alt, sort_order, tier_id) values (${productId}, ${key}, 'trash photo', 99, ${extra!.id})`;
    const count = async () => (await sql`select count(*)::int as n from product_quality_tiers where product_id = ${productId}`)[0]!.n as number;
    const before = await count();
    expect((await products.deleteTier(admin, { productId, tierId: extra!.id })).deleted).toBe(true);
    expect(await count()).toBe(before - 1);
    expect((await sql`select count(*)::int as n from product_quality_tiers where id = ${extra!.id}`)[0]!.n).toBe(0);
    expect((await sql`select count(*)::int as n from product_images where storage_key = ${key}`)[0]!.n).toBe(0);
    expect((await sql`select count(*)::int as n from audit_logs where action = 'tier.delete' and entity_id = ${productId}`)[0]!.n).toBeGreaterThan(0);
    expect(await code(products.deleteTier(admin, { productId, tierId: randomUUID() }))).toBe("NOT_FOUND");
  });

  it("expired and unknown uploads cannot be attached", async () => {
    const u = await storePendingImage(admin, await png());
    await sql`update pending_uploads set expires_at = now() - interval '1 minute' where id = ${u.uploadId}`;
    expect(await code(products.attachImage(admin, { productId, uploadId: u.uploadId, alt: "late", tierId: null }))).toBe("NOT_FOUND");
    expect(await code(products.attachImage(admin, { productId, uploadId: randomUUID(), alt: "who", tierId: null }))).toBe("NOT_FOUND");
  });

  it("bulk status updates what it can and reports products that fail a publish rule", async () => {
    const bare = await products.saveProduct(admin, productInput({ categoryId, name: "Bare test product", slug: `${SLUG}-bare` }));
    created.productIds.push(bare.id);
    const res = await products.bulkSetStatus(admin, { productIds: [bare.id, productId], status: "inactive" });
    expect(res).toEqual({ updated: 2, failed: [] });
    const act = await products.bulkSetStatus(admin, { productIds: [bare.id, productId], status: "active" });
    expect(act.updated).toBe(1);
    expect(act.failed).toHaveLength(1);
    expect(act.failed[0]!.id).toBe(bare.id);
    expect(act.failed[0]!.reason).toMatch(/Cannot publish/);
    const hidden = await q.listProducts({ sort: "newest", page: 1, q: "Bare test product" });
    expect(hidden.items).toEqual([]);
  });

  it("admin list filters", async () => {
    const missingImage = await products.listProductsAdmin({ missing: "image", q: SLUG });
    expect(missingImage.items.map((p) => p.slug)).toEqual([`${SLUG}-bare`]);
    const missingPrice = await products.listProductsAdmin({ missing: "price", q: SLUG });
    expect(missingPrice.items.map((p) => p.slug)).toEqual([`${SLUG}-bare`]);
    expect((await products.listProductsAdmin({ status: "active", q: SLUG })).items.map((p) => p.slug)).toEqual([SLUG]);
  });

  it("category defaults feed standalone logistics; weights missing hides the product from publishing", async () => {
    const parent = await saveCategory(admin, { parentId: null, name: "ZZ Test Cat", slug: `zz-cat-${SLUG.slice(-8)}`, defaultWeightG: null, defaultBulkClass: "normal", sortOrder: 99 });
    created.categoryIds.push(parent.id);
    const noWeight = await products.saveProduct(admin, productInput({ categoryId: parent.id, name: "No weight", slug: `${SLUG}-nw`, internal: { estimatedWeightG: null, bulkClass: "normal", shippingClass: "standard", boxRemoval: false } }));
    created.productIds.push(noWeight.id);
    let issues = (await products.getProductAdmin(noWeight.id))!.publishIssues.map((i) => i.code);
    expect(issues).toContain("WEIGHT_MISSING");
    await saveCategory(admin, { id: parent.id, parentId: null, name: "ZZ Test Cat", slug: `zz-cat-${SLUG.slice(-8)}`, defaultWeightG: 1000, defaultBulkClass: "normal", sortOrder: 99 });
    issues = (await products.getProductAdmin(noWeight.id))!.publishIssues.map((i) => i.code);
    expect(issues).not.toContain("WEIGHT_MISSING");
  });
});

describe("settings versions and repricing", () => {
  let orderSnapshot: unknown;
  let orderId: string;

  it("creates an order fixture whose snapshot must never change", async () => {
    const [tier] = await sql<{ id: string; product_id: string }[]>`select t.id, t.product_id from product_quality_tiers t join products p on p.id = t.product_id where p.slug = ${SLUG} order by t.sort_order limit 1`;
    const [cust] = await sql<{ id: string }[]>`insert into customers (first_name, last_name, email, email_normalized) values ('Zz', 'Test', ${`zz-admin-test-${randomUUID().slice(0, 6)}@example.test`}, ${`zz-admin-test-${randomUUID().slice(0, 6)}@example.test`}) returning id`;
    // email_normalized above differs from email by design of the throwaway fixture; only uniqueness matters.
    await sql`update customers set email = email_normalized where id = ${cust!.id}`;
    const [order] = await sql<{ id: string }[]>`insert into orders (customer_id, status, est_subtotal_cents, est_logistics_cents, est_total_cents, est_weight_g, settings_version_id)
      values (${cust!.id}, 'awaiting_payment', 1800, 1000, 2800, 300, 1) returning id`;
    orderId = order!.id;
    await sql`insert into order_items (order_id, line_no, product_id, tier_id, quantity, product_name, tier_display_name, unit_price_cents, line_total_cents, recommended_unit_price_cents, est_unit_cost_fen, est_unit_domestic_fen, settings_version_id)
      values (${orderId}, 1, ${tier!.product_id}, ${tier!.id}, 1, 'Admin test tee', 'Standard', 1800, 1800, 1800, 5200, 600, 1)`;
    orderSnapshot = await orderState();
    expect(orderSnapshot).toBeTruthy();
  });

  const orderState = async () => ({
    order: (await sql`select * from orders where id = ${orderId}`)[0],
    items: await sql`select * from order_items where order_id = ${orderId} order by line_no`,
  });

  it("save creates a new version without touching prices; preview lists affected tiers; apply updates them", async () => {
    const before = await loadSettingsVersion(db);
    const tierBefore = (await products.getProductAdmin((await db.select({ id: schema.products.id }).from(schema.products).where(eq(schema.products.slug, SLUG)))[0]!.id))!;
    const changed = structuredClone(DEFAULT_SETTINGS);
    changed.fx.internalCnyToCad = 0.3;
    expect(await code(saveSettings(admin, { data: structuredClone(DEFAULT_SETTINGS), note: "same" }))).toBe("VALIDATION");
    const saved = await saveSettings(admin, { data: changed, note: "Raise FX rate" });
    expect(saved.id).toBeGreaterThan(before.id);
    expect(saved.changes).toBe(1);

    // Not applied yet.
    const stillOld = (await products.getProductAdmin(tierBefore.product.id))!;
    expect(stillOld.tiers.map((t) => t.tier.currentPriceCents)).toEqual(tierBefore.tiers.map((t) => t.tier.currentPriceCents));

    const diff = await getSettingsVersionWithDiff(saved.id);
    expect(diff!.changes).toEqual([{ path: "fx.internalCnyToCad", before: 0.245, after: 0.3 }]);

    const preview = await previewRepricing();
    expect(preview.latestVersionId).toBe(saved.id);
    const mine = preview.changes.filter((c) => c.productId === tierBefore.product.id);
    expect(mine.length).toBe(2);
    const overrideRow = mine.find((c) => c.overridden);
    expect(overrideRow).toBeDefined(); // override tier is flagged as unaffected
    expect(mine.filter((c) => !c.overridden).every((c) => c.newRecommendedCents !== c.oldRecommendedCents)).toBe(true);

    // Stale version -> CONFLICT.
    expect(await code(applyRepricing(admin, { settingsVersionId: before.id }))).toBe("CONFLICT");

    const applied = await applyRepricing(admin, { settingsVersionId: saved.id });
    expect(applied.settingsVersionId).toBe(saved.id);
    expect(applied.changed).toBeGreaterThan(0);

    const after = (await products.getProductAdmin(tierBefore.product.id))!;
    const overrideTier = after.tiers.find((t) => t.pricing.manualOverridePriceCents !== null)!;
    expect(overrideTier.tier.currentPriceCents).toBe(overrideTier.pricing.manualOverridePriceCents);
    expect(overrideTier.tier.pricedSettingsVersionId).toBe(saved.id);
    const plain = after.tiers.find((t) => t.pricing.manualOverridePriceCents === null)!;
    expect(plain.tier.currentPriceCents).toBe(plain.pricing.recommendedPriceCents);
    expect(plain.tier.currentPriceCents).toBeGreaterThan(tierBefore.tiers.find((t) => t.tier.id === plain.tier.id)!.tier.currentPriceCents!);

    const audit = await sql<{ after: { tiers: unknown[] } }[]>`select after from audit_logs where action = 'pricing.apply_repricing' and entity_id = ${String(saved.id)}`;
    expect(audit[0]!.after.tiers.length).toBeGreaterThan(0);

    // The public price follows.
    expect((await q.getProductBySlug(SLUG))?.tiers.find((t) => t.id === plain.tier.id)?.priceCents).toBe(plain.tier.currentPriceCents);

    // Order rows (a snapshot) never change.
    expect(await orderState()).toEqual(orderSnapshot);
  });

  it("restoring the default settings and re-applying returns prices to the seeded values", async () => {
    const restored = await saveSettings(admin, { data: structuredClone(DEFAULT_SETTINGS), note: "Restore defaults (test cleanup)" });
    await applyRepricing(admin, { settingsVersionId: restored.id });
    const seeded = await q.getProductBySlug("oversized-plain-tee");
    expect(seeded?.tiers[0]?.priceCents).toBe(1300);
    expect(await orderState()).toEqual(orderSnapshot);
  });

  it("shipping routes CRUD", async () => {
    const { id } = await saveShippingRoute(admin, { name: "ZZ Test route A", routeClass: "economy" });
    await saveShippingRoute(admin, { id, name: "ZZ Test route A", routeClass: "priority", active: false, notes: "x" });
    const [row] = await sql<{ route_class: string; active: boolean }[]>`select route_class, active from shipping_routes where id = ${id}`;
    expect(row).toEqual({ route_class: "priority", active: false });
  });
});
