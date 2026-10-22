import "server-only";
import { and, asc, desc, eq } from "drizzle-orm";
import { cents, fen, grams } from "@/contracts/money";
import { SettingsSchema, type Settings } from "@/contracts/settings";
import { db, schema, type Database } from "@/db/client";
import { evaluateOverride, recommendedPrice, resolveUnitWeight, standaloneEstimate } from "@/domain";

// Materializes engine output onto the catalogue (PRICING_ENGINE §5, §11; SHIPPING_ENGINE §4).
// This file only reads inputs, calls src/domain engine functions and stores the results;
// no pricing or shipping arithmetic lives here.

/** The shared Drizzle db or a transaction handle (the seed and admin actions pass a tx). */
export type Executor = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

export type SettingsVersion = { id: number; data: Settings };

export type PriceTierResult =
  | {
      status: "priced";
      tierId: string;
      recommendedPriceCents: number;
      currentPriceCents: number;
      expectedMarginCents: number;
      overridden: boolean;
    }
  | { status: "skipped"; tierId: string; reason: "NO_PRIMARY_SOURCE" | "TIER_NOT_FOUND" };

const {
  productQualityTiers: tiers,
  productTierPricing: pricing,
  productSources: sources,
  products,
  productInternal,
  categories,
  settingsVersions,
} = schema;

/** The settings version with this id, or the latest when omitted. Parsed through SettingsSchema. */
export async function loadSettingsVersion(ex: Executor, id?: number): Promise<SettingsVersion> {
  const base = ex.select({ id: settingsVersions.id, data: settingsVersions.data }).from(settingsVersions);
  const [row] =
    id === undefined
      ? await base.orderBy(desc(settingsVersions.id)).limit(1)
      : await base.where(eq(settingsVersions.id, id)).limit(1);
  if (!row) throw new Error(id === undefined ? "No settings version exists." : `Settings version ${id} not found.`);
  return { id: row.id, data: SettingsSchema.parse(row.data) };
}

/** Prices one tier: recommended, effective (override wins), expected margin; then refreshes the product's logistics estimate. */
export async function priceTier(
  tierId: string,
  options: { executor?: Executor; settings?: SettingsVersion } = {},
): Promise<PriceTierResult> {
  const ex = options.executor ?? db;
  const settings = options.settings ?? (await loadSettingsVersion(ex));

  const [row] = await ex
    .select({
      productId: tiers.productId,
      valueTier: pricing.valueTier,
      override: pricing.manualOverridePriceCents,
    })
    .from(tiers)
    .innerJoin(pricing, eq(pricing.tierId, tiers.id))
    .where(eq(tiers.id, tierId));
  if (!row) return { status: "skipped", tierId, reason: "TIER_NOT_FOUND" };

  const [source] = await ex
    .select({ costFen: sources.costFen, domesticFen: sources.estimatedDomesticFen })
    .from(sources)
    .where(and(eq(sources.tierId, tierId), eq(sources.role, "primary"), eq(sources.active, true)));
  if (!source) return { status: "skipped", tierId, reason: "NO_PRIMARY_SOURCE" };

  const recommended = recommendedPrice({
    costFen: fen(source.costFen),
    domesticFen: fen(source.domesticFen),
    valueTier: row.valueTier as Parameters<typeof recommendedPrice>[0]["valueTier"],
    fx: { internalCnyToCad: settings.data.fx.internalCnyToCad },
    pricing: settings.data.pricing,
  });

  const overridden = row.override !== null;
  const effectiveCents = overridden ? row.override! : recommended.recommendedPriceCents;
  const evaluated = evaluateOverride({
    overridePriceCents: cents(effectiveCents),
    acquisitionCad: recommended.acquisitionCad,
    minimumProfitCents: recommended.minimumProfitCents,
  });
  const now = new Date();

  await ex
    .update(pricing)
    .set({
      recommendedPriceCents: recommended.recommendedPriceCents,
      expectedMarginCents: evaluated.marginCents,
      pricingInputs: {
        settingsVersionId: settings.id,
        costFen: source.costFen,
        domesticFen: source.domesticFen,
        valueTier: row.valueTier,
        overridden,
        effectivePriceCents: effectiveCents,
        warnings: evaluated.warnings,
        recommended: recommended.breakdown,
        margin: evaluated.breakdown,
      },
      updatedAt: now,
    })
    .where(eq(pricing.tierId, tierId));
  await ex
    .update(tiers)
    .set({ currentPriceCents: effectiveCents, pricedSettingsVersionId: settings.id, pricedAt: now, updatedAt: now })
    .where(eq(tiers.id, tierId));

  await recomputeProductLogistics(row.productId, { executor: ex, settings });
  return {
    status: "priced",
    tierId,
    recommendedPriceCents: recommended.recommendedPriceCents,
    currentPriceCents: effectiveCents,
    expectedMarginCents: evaluated.marginCents,
    overridden,
  };
}

/**
 * Recomputes `standalone_logistics_cents` and `best_value_combined` (SHIPPING_ENGINE §4).
 * Weight resolution §2 at product level: actual warehouse weight, else product estimate, else
 * category (or parent category) default. Variant overrides are per-variant and not applied to
 * the single-unit product estimate. No weight -> both fields reset (product is hidden publicly).
 */
export async function recomputeProductLogistics(
  productId: string,
  options: { executor?: Executor; settings?: SettingsVersion } = {},
): Promise<{ standaloneLogisticsCents: number | null; bestValueCombined: boolean }> {
  const ex = options.executor ?? db;
  const settings = options.settings ?? (await loadSettingsVersion(ex));

  const [row] = await ex
    .select({
      actual: productInternal.actualWarehouseWeightG,
      estimated: productInternal.estimatedWeightG,
      categoryId: products.categoryId,
    })
    .from(products)
    .leftJoin(productInternal, eq(productInternal.productId, products.id))
    .where(eq(products.id, productId));
  if (!row) throw new Error("Product not found.");

  const [cat] = await ex
    .select({ weight: categories.defaultWeightG, parentId: categories.parentId })
    .from(categories)
    .where(eq(categories.id, row.categoryId));
  let categoryDefault = cat?.weight ?? null;
  if (categoryDefault === null && cat?.parentId) {
    const [parent] = await ex.select({ weight: categories.defaultWeightG }).from(categories).where(eq(categories.id, cat.parentId));
    categoryDefault = parent?.weight ?? null;
  }

  const weight = resolveUnitWeight({
    actualWarehouseG: row.actual == null ? null : grams(row.actual),
    variantOverrideG: null,
    productEstimatedG: row.estimated == null ? null : grams(row.estimated),
    categoryDefaultG: categoryDefault === null ? null : grams(categoryDefault),
  });

  let result: { standaloneLogisticsCents: number | null; bestValueCombined: boolean };
  if (weight.ok) {
    const est = standaloneEstimate({ unitWeightG: weight.grams, shipping: settings.data.shipping });
    result = { standaloneLogisticsCents: est.estimateCents, bestValueCombined: est.bestValueCombined };
  } else {
    result = { standaloneLogisticsCents: null, bestValueCombined: false };
  }
  await ex
    .update(products)
    .set({ standaloneLogisticsCents: result.standaloneLogisticsCents, bestValueCombined: result.bestValueCombined })
    .where(eq(products.id, productId));
  return result;
}

/** Applies a settings version to every tier (PRICING_ENGINE §11). Overrides are preserved and re-margined. */
export async function repriceAll(
  settingsVersionId: number,
  options: { executor?: Executor } = {},
): Promise<{ priced: number; skipped: { tierId: string; reason: string }[] }> {
  const run = async (ex: Executor) => {
    const settings = await loadSettingsVersion(ex, settingsVersionId);
    const all = await ex.select({ id: tiers.id }).from(tiers).orderBy(asc(tiers.createdAt), asc(tiers.id));
    let priced = 0;
    const skipped: { tierId: string; reason: string }[] = [];
    for (const t of all) {
      const r = await priceTier(t.id, { executor: ex, settings });
      if (r.status === "priced") priced++;
      else skipped.push({ tierId: r.tierId, reason: r.reason });
    }
    return { priced, skipped };
  };
  if (options.executor) return run(options.executor);
  return db.transaction((tx) => run(tx));
}
