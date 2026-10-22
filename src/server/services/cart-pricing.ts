import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { ValueTier, WeightSource } from "@/contracts/enums";
import { grams, rate } from "@/contracts/money";
import type { CartLineIssue } from "@/contracts/public";
import { schema } from "@/db/client";
import { resolveUnitWeight, standardLogisticsEstimate } from "@/domain";
import { runTierEngine, type Executor, type SettingsVersion } from "./pricing";

// Re-prices cart/order lines from the database. The client supplies ids and quantities only; every
// number here comes from materialized tier prices and the engine (docs/SECURITY.md §5, API.md §6).
// Used by quoteCart (public, read-only) and submitOrderRequest (which also stores the private snapshot).

export const BLOCKING_ISSUES: readonly CartLineIssue[] = ["NOT_FOUND", "INACTIVE", "UNAVAILABLE"];
export const isBlocking = (issue: CartLineIssue | null): boolean => issue !== null && BLOCKING_ISSUES.includes(issue);

export type LineInput = { productId: string; tierId: string; variantId: string; quantity: number };

/** Everything an order_items row needs at submission (docs/DATABASE.md order_items snapshot). */
export type LineSnapshot = {
  productName: string;
  tierDisplayName: string;
  size: string | null;
  colour: string | null;
  imageKey: string | null;
  unitPriceCents: number;
  recommendedUnitPriceCents: number;
  estUnitCostFen: number;
  estUnitDomesticFen: number;
  pricingFxRate: string;
  estUnitAcquisitionCents: number;
  valueTier: ValueTier;
  markupRate: string;
  minProfitCents: number;
  estUnitWeightG: number;
  weightSource: WeightSource;
  primarySourceId: string;
  settingsVersionId: number;
};

export type PricedLine = {
  input: LineInput;
  issue: CartLineIssue | null;
  productName: string;
  tierDisplayName: string;
  size: string | null;
  colour: string | null;
  unitPriceCents: number;
  lineTotalCents: number;
  /** Present for every non-blocking line. */
  snapshot: LineSnapshot | null;
};

export type PricedCart = {
  lines: PricedLine[];
  subtotalCents: number;
  logisticsCents: number;
  totalCents: number;
  totalWeightG: number;
  hasBlockingIssues: boolean;
};

const GENERIC_NAME = "Item no longer available";

export async function priceCartLines(ex: Executor, inputs: readonly LineInput[], settings: SettingsVersion): Promise<PricedCart> {
  const productIds = [...new Set(inputs.map((l) => l.productId))];
  const tierIds = [...new Set(inputs.map((l) => l.tierId))];
  const variantIds = [...new Set(inputs.map((l) => l.variantId))];

  const parent = alias(schema.categories, "parent_category");
  const [productRows, tierRows, variantRows, pricingRows, sourceRows, internalRows, imageRows] = await Promise.all([
    productIds.length === 0
      ? []
      : ex
          .select({
            id: schema.products.id,
            name: schema.products.name,
            status: schema.products.status,
            standaloneLogistics: schema.products.standaloneLogisticsCents,
            categoryActive: schema.categories.active,
            parentActive: parent.active,
            categoryWeight: schema.categories.defaultWeightG,
            parentWeight: parent.defaultWeightG,
          })
          .from(schema.products)
          .innerJoin(schema.categories, eq(schema.categories.id, schema.products.categoryId))
          .leftJoin(parent, eq(parent.id, schema.categories.parentId))
          .where(inArray(schema.products.id, productIds)),
    tierIds.length === 0
      ? []
      : ex
          .select({
            id: schema.productQualityTiers.id,
            productId: schema.productQualityTiers.productId,
            displayName: schema.productQualityTiers.displayName,
            active: schema.productQualityTiers.active,
            price: schema.productQualityTiers.currentPriceCents,
          })
          .from(schema.productQualityTiers)
          .where(inArray(schema.productQualityTiers.id, tierIds)),
    variantIds.length === 0
      ? []
      : ex
          .select({
            id: schema.productVariants.id,
            productId: schema.productVariants.productId,
            size: schema.productVariants.size,
            colour: schema.productVariants.colour,
            availability: schema.productVariants.availability,
            active: schema.productVariants.active,
            weightOverrideG: schema.productVariants.weightOverrideG,
          })
          .from(schema.productVariants)
          .where(inArray(schema.productVariants.id, variantIds)),
    tierIds.length === 0
      ? []
      : ex
          .select({
            tierId: schema.productTierPricing.tierId,
            valueTier: schema.productTierPricing.valueTier,
            override: schema.productTierPricing.manualOverridePriceCents,
          })
          .from(schema.productTierPricing)
          .where(inArray(schema.productTierPricing.tierId, tierIds)),
    tierIds.length === 0
      ? []
      : ex
          .select({
            id: schema.productSources.id,
            tierId: schema.productSources.tierId,
            costFen: schema.productSources.costFen,
            domesticFen: schema.productSources.estimatedDomesticFen,
          })
          .from(schema.productSources)
          .where(and(inArray(schema.productSources.tierId, tierIds), eq(schema.productSources.role, "primary"), eq(schema.productSources.active, true))),
    productIds.length === 0
      ? []
      : ex
          .select({
            productId: schema.productInternal.productId,
            actual: schema.productInternal.actualWarehouseWeightG,
            estimated: schema.productInternal.estimatedWeightG,
          })
          .from(schema.productInternal)
          .where(inArray(schema.productInternal.productId, productIds)),
    productIds.length === 0
      ? []
      : ex
          .select({
            productId: schema.productImages.productId,
            key: schema.productImages.storageKey,
            tierId: schema.productImages.tierId,
            colour: schema.productImages.colour,
          })
          .from(schema.productImages)
          .where(inArray(schema.productImages.productId, productIds))
          .orderBy(asc(schema.productImages.sortOrder), asc(schema.productImages.createdAt), asc(schema.productImages.id)),
  ]);

  const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));
  const products = byId(productRows);
  const tiers = byId(tierRows);
  const variants = byId(variantRows);
  const pricing = new Map(pricingRows.map((r) => [r.tierId, r]));
  const sources = new Map(sourceRows.map((r) => [r.tierId, r]));
  const internal = new Map(internalRows.map((r) => [r.productId, r]));

  const imageFor = (productId: string, tierId: string, colour: string | null): string | null => {
    const imgs = imageRows.filter((i) => i.productId === productId);
    const match =
      imgs.find((i) => i.tierId === tierId && colour !== null && i.colour === colour) ??
      imgs.find((i) => colour !== null && i.colour === colour && i.tierId === null) ??
      imgs.find((i) => i.tierId === tierId) ??
      imgs[0];
    return match?.key ?? null;
  };

  const lines: PricedLine[] = inputs.map((input) => {
    const blocked = (issue: CartLineIssue, name = GENERIC_NAME): PricedLine => ({
      input,
      issue,
      productName: name,
      tierDisplayName: "",
      size: null,
      colour: null,
      unitPriceCents: 0,
      lineTotalCents: 0,
      snapshot: null,
    });

    const product = products.get(input.productId);
    const tier = tiers.get(input.tierId);
    const variant = variants.get(input.variantId);
    if (!product || !tier || !variant || tier.productId !== product.id || variant.productId !== product.id) return blocked("NOT_FOUND");

    const visible =
      product.status === "active" &&
      product.standaloneLogistics !== null &&
      product.categoryActive &&
      (product.parentActive === null || product.parentActive) &&
      tier.active &&
      tier.price !== null &&
      variant.active;
    if (!visible) return blocked("INACTIVE");

    const unitPriceCents = tier.price!;
    const display = {
      input,
      productName: product.name,
      tierDisplayName: tier.displayName,
      size: variant.size,
      colour: variant.colour,
      unitPriceCents,
      lineTotalCents: unitPriceCents * input.quantity,
    };
    if (variant.availability === "unavailable") return { ...display, issue: "UNAVAILABLE", snapshot: null };

    const tierPricing = pricing.get(tier.id);
    const source = sources.get(tier.id);
    const internalRow = internal.get(product.id);
    const weight = resolveUnitWeight({
      actualWarehouseG: internalRow?.actual == null ? null : grams(internalRow.actual),
      variantOverrideG: variant.weightOverrideG === null ? null : grams(variant.weightOverrideG),
      productEstimatedG: internalRow?.estimated == null ? null : grams(internalRow.estimated),
      categoryDefaultG: (product.categoryWeight ?? product.parentWeight) === null ? null : grams((product.categoryWeight ?? product.parentWeight)!),
    });
    // A visible product always has these; if the data is inconsistent the line cannot be priced safely.
    if (!tierPricing || !source || !weight.ok) return { ...display, issue: "UNAVAILABLE", snapshot: null };

    const run = runTierEngine(
      { valueTier: tierPricing.valueTier as ValueTier, override: tierPricing.override, costFen: source.costFen, domesticFen: source.domesticFen },
      settings.data,
    );
    const snapshot: LineSnapshot = {
      productName: product.name,
      tierDisplayName: tier.displayName,
      size: variant.size,
      colour: variant.colour,
      imageKey: imageFor(product.id, tier.id, variant.colour),
      unitPriceCents,
      recommendedUnitPriceCents: run.recommended.recommendedPriceCents,
      estUnitCostFen: source.costFen,
      estUnitDomesticFen: source.domesticFen,
      pricingFxRate: rate(settings.data.fx.internalCnyToCad),
      estUnitAcquisitionCents: run.recommended.acquisitionCents,
      valueTier: tierPricing.valueTier as ValueTier,
      markupRate: run.recommended.markupRate,
      minProfitCents: run.recommended.minimumProfitCents,
      estUnitWeightG: weight.grams,
      weightSource: weight.source,
      primarySourceId: source.id,
      settingsVersionId: settings.id,
    };
    return { ...display, issue: variant.availability === "check_availability" ? "CHECK_AVAILABILITY" : null, snapshot };
  });

  const usable = lines.filter((l) => !isBlocking(l.issue) && l.snapshot);
  const subtotalCents = usable.reduce((sum, l) => sum + l.lineTotalCents, 0);
  let logisticsCents = 0;
  let totalWeightG = 0;
  if (usable.length > 0) {
    const est = standardLogisticsEstimate({
      lines: usable.map((l) => ({ unitWeightG: grams(l.snapshot!.estUnitWeightG), quantity: l.input.quantity })),
      shipping: settings.data.shipping,
    });
    logisticsCents = est.estimateCents;
    totalWeightG = est.totalWeightG;
  }
  return {
    lines,
    subtotalCents,
    logisticsCents,
    totalCents: subtotalCents + logisticsCents,
    totalWeightG,
    hasBlockingIssues: lines.some((l) => isBlocking(l.issue)),
  };
}
