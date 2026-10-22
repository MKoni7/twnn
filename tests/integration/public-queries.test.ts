import "../support/load-env";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { PRODUCT_PAGE_SIZE } from "@/contracts/public-queries";
import { db, schema } from "@/db/client";
import { CANARY } from "@/db/seed/catalogue-data";
import * as q from "@/server/public/catalogue-core";
import * as reviews from "@/server/public/reviews-core";
import { getStorefrontSettings } from "@/server/public/settings-core";
import { loadSettingsVersion, priceTier, repriceAll } from "@/server/services/pricing";

const DRAFTS = ["cropped-pullover-hoodie", "canvas-web-belt"];
const base = { sort: "newest" as const, page: 1 };

describe("public catalogue reads (seeded database)", () => {
  it("lists only active products; drafts are hidden", async () => {
    const all = await q.listProducts({ ...base });
    expect(all.total).toBe(18);
    expect(all.pageSize).toBe(PRODUCT_PAGE_SIZE);
    expect(all.items).toHaveLength(18);
    for (const slug of DRAFTS) expect(all.items.find((p) => p.slug === slug)).toBeUndefined();
    expect(all.items.every((p) => p.fromPriceCents > 0 && p.image !== null)).toBe(true);
  });

  it("fromPriceCents comes from the engine (oversized tee: 38 CNY x 0.245 = 9.31, +3 profit, rounds up to $13)", async () => {
    const r = await q.listProducts({ ...base, q: "oversized plain tee" });
    expect(r.items.find((p) => p.slug === "oversized-plain-tee")?.fromPriceCents).toBe(1300);
  });

  it("category filter matches a top-level slug including children, or a subcategory", async () => {
    const tops = await q.listProducts({ ...base, category: "tops" });
    const hoodies = await q.listProducts({ ...base, category: "hoodies" });
    expect(hoodies.total).toBeGreaterThan(0);
    expect(tops.total).toBeGreaterThan(hoodies.total);
    expect(hoodies.items.every((p) => p.categorySlug === "hoodies")).toBe(true);
    expect(tops.items.some((p) => p.categorySlug === "t-shirts")).toBe(true);
    expect((await q.listProducts({ ...base, category: "nope" })).total).toBe(0);
  });

  it("audience, size, verified, price and search filters", async () => {
    const women = await q.listProducts({ ...base, audience: "women" });
    expect(women.items.length).toBeGreaterThan(0);
    expect(women.items.every((p) => p.slug !== "cropped-pullover-hoodie")).toBe(true);
    // D-D13: women/men include unisex; unisex shows unisex only.
    expect(women.items.every((p) => p.audience === "women" || p.audience === "unisex")).toBe(true);
    expect(women.items.some((p) => p.audience === "unisex")).toBe(true);
    const men = await q.listProducts({ ...base, audience: "men" });
    expect(men.items.every((p) => p.audience === "men" || p.audience === "unisex")).toBe(true);
    const unisex = await q.listProducts({ ...base, audience: "unisex" });
    expect(unisex.items.length).toBeGreaterThan(0);
    expect(unisex.items.every((p) => p.audience === "unisex")).toBe(true);

    const size44 = await q.listProducts({ ...base, size: "44" });
    expect(size44.items.length).toBeGreaterThan(0);
    expect(size44.items.every((p) => p.categorySlug === "sneakers")).toBe(true);

    expect((await q.listProducts({ ...base, verified: true })).total).toBe(0);

    const cheap = await q.listProducts({ ...base, maxPriceCents: 5000 });
    expect(cheap.items.length).toBeGreaterThan(0);
    expect(cheap.items.every((p) => p.fromPriceCents < 5000)).toBe(true);
    const ranged = await q.listProducts({ ...base, minPrice: 20, maxPrice: 50 });
    expect(ranged.items.every((p) => p.fromPriceCents >= 2000 && p.fromPriceCents <= 5000)).toBe(true);

    const search = await q.listProducts({ ...base, q: "hoodie" });
    expect(search.items.map((p) => p.slug)).toContain("fleece-pullover-hoodie");
    expect(search.items.map((p) => p.slug)).not.toContain("cropped-pullover-hoodie");
    // LIKE wildcards in the query are literal.
    expect((await q.listProducts({ ...base, q: "%" })).total).toBe(0);
  });

  it("sorts by price and paginates", async () => {
    const asc = (await q.listProducts({ ...base, sort: "price_asc" })).items.map((p) => p.fromPriceCents);
    const desc = (await q.listProducts({ ...base, sort: "price_desc" })).items.map((p) => p.fromPriceCents);
    expect(asc).toEqual([...asc].sort((a, b) => a - b));
    expect(desc).toEqual([...desc].sort((a, b) => b - a));
    const page2 = await q.listProducts({ ...base, page: 2 });
    expect(page2.items).toHaveLength(0);
    expect(page2.total).toBe(18);
  });

  it("featured returns up to limit", async () => {
    expect(await q.listFeaturedProducts(5)).toHaveLength(5);
    expect(await q.listFeaturedProducts(0)).toEqual([]);
  });

  it("product detail: priced tiers, variants, images and standalone logistics", async () => {
    const p = await q.getProductBySlug("fleece-pullover-hoodie");
    expect(p).not.toBeNull();
    expect(p!.tiers).toHaveLength(2);
    expect(p!.tiers.every((t) => t.priceCents > 0)).toBe(true);
    expect(p!.variants.length).toBeGreaterThan(0);
    expect(p!.images.length).toBe(1);
    expect(p!.standaloneLogisticsCents).toBe(2500); // 0.83 kg x $30 = $24.90 -> $25
    expect(p!.bestValueCombined).toBe(false);
    expect(p!.reviewSummary).toEqual({ count: 0, averageStars: null });
    expect(p!.parentCategory?.slug).toBe("tops");
  });

  it("minimum dominates for a belt: $10 and best-value flag", async () => {
    const p = await q.getProductBySlug("reversible-leather-belt");
    expect(p!.standaloneLogisticsCents).toBe(1000);
    expect(p!.bestValueCombined).toBe(true);
  });

  it("drafts, unknown and malformed slugs return null", async () => {
    for (const slug of [...DRAFTS, "does-not-exist", "../etc/passwd", "UPPER", ""]) {
      expect(await q.getProductBySlug(slug)).toBeNull();
    }
  });

  it("getProductCardsByIds omits drafts/unknown/malformed ids, preserves order, rejects > 100", async () => {
    const [a, b] = (await q.listProducts({ ...base })).items;
    const [draft] = await db.select({ id: schema.products.id }).from(schema.products).where(eq(schema.products.slug, DRAFTS[0]!));
    const out = await q.getProductCardsByIds([b!.id, draft!.id, "not-a-uuid", "00000000-0000-4000-8000-000000000000", a!.id, b!.id]);
    expect(out.map((p) => p.id)).toEqual([b!.id, a!.id]);
    expect(await q.getProductCardsByIds([])).toEqual([]);
    await expect(q.getProductCardsByIds(Array.from({ length: 101 }, () => a!.id))).rejects.toThrow(RangeError);
  });

  it("categories and sizes", async () => {
    const cats = await q.listCategories();
    expect(cats.map((c) => c.slug)).toEqual(expect.arrayContaining(["tops", "t-shirts", "hoodies", "belts"]));
    const sizes = await q.listSizeOptions();
    expect(sizes).toEqual(expect.arrayContaining(["S", "M", "L", "XL", "42"]));
    expect(new Set(sizes).size).toBe(sizes.length);
  });

  it("reviews are empty until approved reviews exist", async () => {
    const [p] = (await q.listProducts({ ...base })).items;
    expect(await reviews.listApprovedReviews(p!.id)).toEqual([]);
    expect(await reviews.listApprovedReviews("nope")).toEqual([]);
  });

  it("storefront settings expose only the public fields", async () => {
    const s = await getStorefrontSettings();
    expect(Object.keys(s).sort()).toEqual(["pickupDeliveryNote", "quoteExpiryDays", "taxNote", "underPriceThresholdCents"]);
    expect(s.underPriceThresholdCents).toBe(5000);
    expect(s.quoteExpiryDays).toBe(7);
  });

  it("no public output contains supplier, cost or canary values", async () => {
    const canary = await q.getProductBySlug("heavyweight-cotton-tee");
    expect(canary?.slug).toBe("heavyweight-cotton-tee"); // canary product stays active
    const everything = JSON.stringify([
      await q.listProducts({ ...base }),
      canary,
      await q.listFeaturedProducts(24),
      await q.listCategories(),
      await getStorefrontSettings(),
    ]);
    const needles = [
      CANARY.supplierName,
      CANARY.sourceUrl,
      CANARY.note,
      String(CANARY.costFen),
      String(CANARY.comparableRetailCents),
      "canary.invalid",
      "costFen",
      "internalCnyToCad",
      "manualOverride",
    ];
    for (const needle of needles) expect(everything).not.toContain(needle);
  });
});

class Rollback extends Error {}
async function inRollback(fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<void>) {
  try {
    await db.transaction(async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
}

async function tierIdOf(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], slug: string) {
  const [t] = await tx
    .select({ id: schema.productQualityTiers.id })
    .from(schema.productQualityTiers)
    .innerJoin(schema.products, eq(schema.products.id, schema.productQualityTiers.productId))
    .where(eq(schema.products.slug, slug));
  return t!.id;
}

describe("pricing service", () => {
  it("is idempotent and stores the engine breakdown", async () => {
    await inRollback(async (tx) => {
      const id = await tierIdOf(tx, "oversized-plain-tee");
      const first = await priceTier(id, { executor: tx });
      const second = await priceTier(id, { executor: tx });
      expect(first).toEqual(second);
      expect(first).toMatchObject({ status: "priced", recommendedPriceCents: 1300, currentPriceCents: 1300, overridden: false });
      const [pr] = await tx.select().from(schema.productTierPricing).where(eq(schema.productTierPricing.tierId, id));
      expect(pr!.recommendedPriceCents).toBe(1300);
      expect(pr!.expectedMarginCents).toBe(1300 - 931);
      expect(pr!.pricingInputs).toMatchObject({ settingsVersionId: (await loadSettingsVersion(tx)).id, costFen: 3200, domesticFen: 600 });
    });
  });

  it("keeps a manual override as the effective price while updating the recommendation", async () => {
    await inRollback(async (tx) => {
      const id = await tierIdOf(tx, "oversized-plain-tee");
      await tx.update(schema.productTierPricing).set({ manualOverridePriceCents: 2000 }).where(eq(schema.productTierPricing.tierId, id));
      const r = await priceTier(id, { executor: tx });
      expect(r).toMatchObject({ recommendedPriceCents: 1300, currentPriceCents: 2000, overridden: true });
      const [tier] = await tx.select().from(schema.productQualityTiers).where(eq(schema.productQualityTiers.id, id));
      expect(tier!.currentPriceCents).toBe(2000);
      expect(tier!.pricedSettingsVersionId).toBe((await loadSettingsVersion(tx)).id);
    });
  });

  it("repriceAll prices every tier that has a primary source", async () => {
    await inRollback(async (tx) => {
      const latest = await loadSettingsVersion(tx);
      const r = await repriceAll(latest.id, { executor: tx });
      expect(r.skipped).toEqual([]);
      const all = await tx.select({ id: schema.productQualityTiers.id }).from(schema.productQualityTiers);
      expect(r.priced).toBe(all.length);
    });
  });
});
