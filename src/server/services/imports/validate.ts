import "server-only";
import { AUDIENCE, AVAILABILITY, BULK_CLASS, SUPPLIER_PLATFORM, VALUE_TIER, type ImportRowStatus } from "@/contracts/enums";
import { grams } from "@/contracts/money";
import type { Settings } from "@/contracts/settings";
import { resolveUnitWeight, standaloneEstimate } from "@/domain";
import { yupooStoreOf } from "@/lib/yupoo-store";
import { cadTextToCents, cnyTextToFen } from "../common";
import { runTierEngine } from "../pricing";
import { MONEY_RE, type NormalizedRow, normalizeKey, slugify, splitList, splitRefs, tierCodeOf } from "./normalize";

// Typed parsing + validation of cleaned import rows (docs/IMPORTS.md § Validation rules). Deterministic and
// pure given a ValidationContext, so any edit can simply re-run the whole batch. All money math is delegated
// to the engine through runTierEngine / standaloneEstimate; nothing here computes prices.

export type Issue = { field: string; severity: "warning" | "error"; message: string };

export const UNASSIGNED_SUPPLIER = "Unassigned (import)";

export type CategoryRef = {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  defaultWeightG: number | null;
  defaultBulkClass: string;
  active: boolean;
};
export type SupplierRef = { id: string; name: string; platform: string };

export type ValidationContext = {
  categories: CategoryRef[];
  /** Non-archived suppliers. */
  suppliers: SupplierRef[];
  /** Slugs that already belong to a product. */
  existingSlugs: ReadonlySet<string>;
  settings: Settings;
  /** Lower-cased file names uploaded as bulk images for this batch. */
  imageFiles: ReadonlySet<string>;
};

export type ImageRef = { kind: "url"; url: string } | { kind: "file"; name: string };

export type ParsedValues = {
  name: string;
  slug: string;
  groupKey: string;
  categoryId: string | null;
  audience: "men" | "women" | "unisex";
  brand: string | null;
  description: string;
  verified: boolean;
  tierCode: string;
  tierName: string;
  customerFacing: boolean;
  valueTier: "basic" | "standard" | "strong_value" | "premium_opportunity";
  costFen: number | null;
  domesticFen: number;
  overrideCents: number | null;
  comparableCents: number | null;
  sizes: string[];
  colours: string[];
  /** Name to look up / create; the unassigned placeholder when the row has none. */
  supplierName: string;
  supplierId: string | null;
  createSupplier: boolean;
  platform: string;
  sourceUrl: string | null;
  weightG: number | null;
  /** Row weight, else category default (what the engine will use). */
  effectiveWeightG: number | null;
  bulkClass: "compact" | "normal" | "bulky";
  availability: "available" | "check_availability" | "unavailable";
  images: ImageRef[];
  /** "colour": this row is one colourway (tier) of a grouped product (D-D38). */
  optionAxis: "quality" | "colour";
};

export type RowPreview = {
  acquisitionCents: number;
  recommendedCents: number;
  effectiveCents: number;
  marginCents: number;
  overridden: boolean;
  standaloneLogisticsCents: number | null;
  engineWarnings: string[];
};

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** Key that groups rows into one product: explicit product_key, else the normalized name. */
export const effectiveKey = (n: NormalizedRow): string => normalizeKey(n.product_key || n.product_name || "");

// ── Category resolution ──────────────────────────────────────────────────────

function findCategories(list: CategoryRef[], text: string): CategoryRef[] {
  const slug = text.trim().toLowerCase();
  const key = normalizeKey(text);
  const bySlug = list.filter((c) => c.slug === slug || c.slug === slugify(text));
  if (bySlug.length) return bySlug;
  return list.filter((c) => normalizeKey(c.name) === key);
}

export function resolveCategory(ctx: ValidationContext, category: string, subcategory: string): { category: CategoryRef } | { error: string } {
  if (!category) return { error: "Category is required." };
  if (subcategory) {
    const parents = findCategories(ctx.categories.filter((c) => c.parentId === null), category);
    if (parents.length === 0) return { error: `Category "${category}" does not exist. Map it to an existing category.` };
    if (parents.length > 1) return { error: `Category "${category}" matches more than one category; use its slug.` };
    const children = findCategories(ctx.categories.filter((c) => c.parentId === parents[0]!.id), subcategory);
    if (children.length === 0) return { error: `Subcategory "${subcategory}" does not exist under "${parents[0]!.name}".` };
    if (children.length > 1) return { error: `Subcategory "${subcategory}" is ambiguous; use its slug.` };
    return { category: children[0]! };
  }
  const found = findCategories(ctx.categories, category);
  if (found.length === 0) return { error: `Category "${category}" does not exist. Map it to an existing category.` };
  if (found.length > 1) return { error: `Category "${category}" matches more than one category; use its slug.` };
  return { category: found[0]! };
}

function categoryDefaultWeight(ctx: ValidationContext, cat: CategoryRef | null): number | null {
  if (!cat) return null;
  if (cat.defaultWeightG !== null) return cat.defaultWeightG;
  const parent = cat.parentId ? ctx.categories.find((c) => c.id === cat.parentId) : undefined;
  return parent?.defaultWeightG ?? null;
}

// ── Typed parse of one row ───────────────────────────────────────────────────

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[]): T | null {
  return value && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

export function parseValues(n: NormalizedRow, ctx: ValidationContext): { values: ParsedValues; issues: Issue[] } {
  const issues: Issue[] = [];
  const err = (field: string, message: string) => issues.push({ field, severity: "error", message });
  const warn = (field: string, message: string) => issues.push({ field, severity: "warning", message });

  // Name / key / slug
  const name = n.product_name ?? "";
  if (!name) err("product_name", "Product name is required.");
  else if (name.length > 160) err("product_name", "Product name must be 160 characters or fewer.");
  const groupKey = effectiveKey(n);
  const slug = slugify(n.product_key || name);
  if (name && !slug) err("product_name", "A URL cannot be built from this name. Set product_key using letters or numbers.");

  // Category
  const resolved = resolveCategory(ctx, n.category ?? "", n.subcategory ?? "");
  let category: CategoryRef | null = null;
  if ("error" in resolved) err("category", resolved.error);
  else {
    category = resolved.category;
    if (!category.active) warn("category", `Category "${category.name}" is inactive.`);
  }

  // Simple enums with safe defaults
  let audience = oneOf(n.audience, AUDIENCE.values);
  if (!audience) {
    if (n.audience) warn("audience", `Unknown audience "${n.audience}"; using unisex.`);
    audience = "unisex";
  }
  let availability = oneOf(n.availability, AVAILABILITY.values);
  if (!availability) {
    if (n.availability) warn("availability", `Unknown availability "${n.availability}"; using available.`);
    availability = "available";
  }
  const categoryBulk = oneOf(category?.defaultBulkClass, BULK_CLASS.values) ?? "normal";
  let bulkClass = oneOf(n.bulk_class, BULK_CLASS.values);
  if (!bulkClass) {
    if (n.bulk_class) warn("bulk_class", `Unknown bulk class "${n.bulk_class}"; using ${categoryBulk}.`);
    bulkClass = categoryBulk;
  }
  let platform: string | null = oneOf(n.platform, SUPPLIER_PLATFORM.values);
  if (!platform && n.platform) warn("platform", `Unknown platform "${n.platform}"; using other.`);
  let valueTier = oneOf(n.value_tier, VALUE_TIER.values);
  if (!valueTier) {
    if (n.value_tier) err("value_tier", `Unknown value tier "${n.value_tier}". Use basic, standard, strong_value or premium_opportunity.`);
    valueTier = "standard";
  }
  let verified = false;
  if (n.verified === "yes") verified = true;
  else if (n.verified && n.verified !== "no") warn("verified", `Could not read "${n.verified}" as yes/no; using no.`);

  // Brand / description
  const brand = n.brand ?? "";
  if (brand.length > 80) err("brand", "Brand must be 80 characters or fewer.");
  if (brand) warn("brand", "Brand present: the legitimate-goods attestation is required before this product can go live. It will import as a draft.");
  const description = n.description ?? "";
  if (description.length > 5000) err("description", "Description must be 5000 characters or fewer.");

  // Tier
  let tierCode = "default";
  let tierName = "Standard";
  let customerFacing = false;
  if (n.quality_tier) {
    tierName = n.quality_tier;
    tierCode = tierCodeOf(n.quality_tier);
    customerFacing = true;
    if (!tierCode) err("quality_tier", "Quality tier needs letters or numbers.");
    if (tierName.length > 80) err("quality_tier", "Quality tier must be 80 characters or fewer.");
  }
  const optionAxis = n.option_axis === "colour" ? "colour" : "quality";
  if (optionAxis === "colour" && !n.quality_tier) err("quality_tier", "Each colourway needs a colour name (quality_tier), e.g. \"Black / Red\".");

  // Money
  const money = (field: "cny_cost" | "china_domestic_shipping" | "public_selling_price" | "comparable_retail", currency: "cny" | "cad", required: boolean): number | null => {
    const text = n[field];
    if (!text) {
      if (required) err(field, "A cost in CNY is required.");
      return null;
    }
    if (!MONEY_RE.test(text)) {
      err(field, `"${text}" is not an amount. Enter a number like 130.00 (up to 7 digits, no negatives).`);
      return null;
    }
    if (/\.\d{3,}/.test(text)) warn(field, `"${text}" has more than 2 decimals and will be rounded half-up.`);
    return currency === "cny" ? cnyTextToFen(text) : cadTextToCents(text);
  };
  const costFen = money("cny_cost", "cny", true);
  const domesticFen = money("china_domestic_shipping", "cny", false) ?? 0;
  const overrideCents = money("public_selling_price", "cad", false);
  const comparableCents = money("comparable_retail", "cad", false);

  // Lists
  const sizes = splitList(n.size_options);
  const colours = splitList(n.colour_options);
  if (sizes.length > 30 || sizes.some((s) => s.length > 20)) err("size_options", "At most 30 sizes of 20 characters each.");
  if (colours.length > 30 || colours.some((s) => s.length > 40)) err("colour_options", "At most 30 colours of 40 characters each.");

  // Supplier
  let supplierName = n.supplier ?? "";
  let supplierId: string | null = null;
  let createSupplier = n.create_supplier === "yes";
  // No supplier but a Yupoo album link: the store is the supplier, created on first publish (D-D37).
  const store = supplierName ? null : yupooStoreOf(n.private_source_url);
  if (store) {
    supplierName = store;
    createSupplier = true;
    platform ??= "yupoo";
  } else if (!supplierName) {
    supplierName = UNASSIGNED_SUPPLIER;
    warn("supplier", `No supplier given; the source will be attached to "${UNASSIGNED_SUPPLIER}".`);
  } else if (supplierName.length > 120) {
    err("supplier", "Supplier name must be 120 characters or fewer.");
  }
  const lower = supplierName.toLowerCase();
  const found = ctx.suppliers.find((s) => s.name.trim().toLowerCase() === lower);
  if (found) {
    supplierId = found.id;
    platform ??= oneOf(found.platform, SUPPLIER_PLATFORM.values);
  } else if (store) {
    // New store supplier: created on publish without a warning, so these rows stay "valid".
  } else if (supplierName !== UNASSIGNED_SUPPLIER || n.supplier) {
    if (createSupplier) warn("supplier", `Supplier "${supplierName}" does not exist and will be created.`);
    else err("supplier", `Supplier "${supplierName}" does not exist. Map it to an existing supplier or choose "create new".`);
  }
  platform ??= "other";

  // Source URL
  let sourceUrl: string | null = null;
  if (n.private_source_url) {
    try {
      const u = new URL(n.private_source_url);
      if (u.protocol !== "https:" || n.private_source_url.length > 2000) throw new Error("bad");
      sourceUrl = u.toString();
    } catch {
      warn("private_source_url", "Not a valid https URL; it will be ignored.");
    }
  }

  // Weight
  let weightG: number | null = null;
  if (n.weight_g) {
    const w = Number(n.weight_g);
    if (!/^\d+$/.test(n.weight_g) || w < 1 || w > 50000) err("weight_g", `"${n.weight_g}" is not a weight. Use whole grams between 1 and 50000.`);
    else weightG = w;
  }
  const effectiveWeightG = weightG ?? categoryDefaultWeight(ctx, category);
  if (effectiveWeightG === null && category) err("weight_g", "Weight is required: set weight_g or give the category a default weight.");

  // Images (syntax only; URLs are fetched, with the SSRF guard, at publish)
  const images: ImageRef[] = [];
  const refs = splitRefs(n.image_refs);
  if (refs.length > 10) warn("image_refs", "Only the first 10 image references are used.");
  for (const ref of refs.slice(0, 10)) {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(ref)) {
      try {
        const u = new URL(ref);
        if (u.protocol !== "https:") throw new Error("scheme");
        images.push({ kind: "url", url: u.toString() });
      } catch {
        warn("image_refs", `"${ref.slice(0, 80)}" is not an https URL; it will be ignored.`);
      }
    } else if (/^[^/\\]{1,200}\.(jpe?g|png|webp)$/i.test(ref)) {
      if (ctx.imageFiles.has(ref.toLowerCase())) images.push({ kind: "file", name: ref });
      else warn("image_refs", `No uploaded image named "${ref}". Upload it in the bulk image step.`);
    } else {
      warn("image_refs", `"${ref.slice(0, 80)}" is neither an https URL nor an image file name; it will be ignored.`);
    }
  }

  return {
    values: {
      name, slug, groupKey,
      categoryId: category?.id ?? null,
      audience, brand: brand || null, description, verified,
      tierCode, tierName, customerFacing, valueTier,
      costFen, domesticFen, overrideCents, comparableCents,
      sizes, colours, supplierName, supplierId, createSupplier, platform, sourceUrl,
      weightG, effectiveWeightG, bulkClass, availability, images,
      optionAxis,
    },
    issues,
  };
}

// ── Engine preview ───────────────────────────────────────────────────────────

/** Acquisition, recommended, effective, margin and standalone logistics for one row, via the engine. */
export function computePreview(v: ParsedValues, ctx: ValidationContext): RowPreview | null {
  if (v.costFen === null) return null;
  const run = runTierEngine({ valueTier: v.valueTier, override: v.overrideCents, costFen: v.costFen, domesticFen: v.domesticFen }, ctx.settings);
  let standalone: number | null = null;
  if (v.effectiveWeightG !== null) {
    const w = resolveUnitWeight({ actualWarehouseG: null, variantOverrideG: null, productEstimatedG: grams(v.effectiveWeightG), categoryDefaultG: null });
    if (w.ok) standalone = standaloneEstimate({ unitWeightG: w.grams, shipping: ctx.settings.shipping }).estimateCents as number;
  }
  const recommended = run.recommended.recommendedPriceCents as number;
  return {
    acquisitionCents: run.recommended.acquisitionCents as number,
    recommendedCents: recommended,
    effectiveCents: run.effectiveCents,
    marginCents: run.evaluated.marginCents as number,
    overridden: v.overrideCents !== null && v.overrideCents !== recommended,
    standaloneLogisticsCents: standalone,
    engineWarnings: run.evaluated.warnings.map(String),
  };
}

// ── Batch validation ─────────────────────────────────────────────────────────

export type RowInput = { id: string; rowNumber: number; normalized: NormalizedRow };
export type RowResult = { id: string; status: Extract<ImportRowStatus, "valid" | "warning" | "error">; issues: Issue[] };

export const statusOf = (issues: Issue[]): RowResult["status"] =>
  issues.some((i) => i.severity === "error") ? "error" : issues.length ? "warning" : "valid";

export function validateRow(n: NormalizedRow, ctx: ValidationContext): { issues: Issue[]; values: ParsedValues; preview: RowPreview | null } {
  const { values, issues } = parseValues(n, ctx);
  const preview = computePreview(values, ctx);
  if (preview) {
    if (preview.overridden) {
      issues.push({
        field: "public_selling_price",
        severity: "warning",
        message: `Selling price ${dollars(values.overrideCents!)} differs from the recommended ${dollars(preview.recommendedCents)}; it will be saved as a manual override.`,
      });
      if (preview.engineWarnings.includes("BELOW_COST")) {
        issues.push({ field: "public_selling_price", severity: "warning", message: `Selling price is below the acquisition cost (${dollars(preview.acquisitionCents)}).` });
      } else if (preview.engineWarnings.includes("BELOW_MIN_PROFIT")) {
        issues.push({ field: "public_selling_price", severity: "warning", message: "Selling price is below the minimum acceptable profit." });
      }
    }
  }
  if (values.slug && ctx.existingSlugs.has(values.slug)) {
    issues.push({
      field: "product_name",
      severity: "warning",
      message: `A product with the URL "${values.slug}" already exists. It is skipped unless "update existing" is enabled when publishing.`,
    });
  }
  if (values.costFen !== null && values.costFen === 0) {
    issues.push({ field: "cny_cost", severity: "warning", message: "Cost is zero." });
  }
  return { issues, values, preview };
}

/** Validates every row; cross-row rules (duplicate key+tier, inconsistent product details) need the whole file. */
export function validateBatch(rows: RowInput[], ctx: ValidationContext): RowResult[] {
  const ordered = [...rows].sort((a, b) => a.rowNumber - b.rowNumber);
  const firstByKeyTier = new Map<string, RowInput>();
  const firstByKey = new Map<string, { row: RowInput; values: ParsedValues }>();
  const results: RowResult[] = [];
  for (const row of ordered) {
    const { issues, values } = validateRow(row.normalized, ctx);
    if (values.groupKey) {
      const tierKey = `${values.groupKey}\u0000${values.tierCode}`;
      const dup = firstByKeyTier.get(tierKey);
      if (dup) {
        issues.push({
          field: "quality_tier",
          severity: "error",
          message:
            values.optionAxis === "colour"
              ? `Same colour name as row ${dup.rowNumber} in this product. Give one of them a different colour name.`
              : `Duplicate product and tier: same as row ${dup.rowNumber}. Give it a different quality_tier or product_key.`,
        });
      } else firstByKeyTier.set(tierKey, row);

      const first = firstByKey.get(values.groupKey);
      if (!first) firstByKey.set(values.groupKey, { row, values });
      else {
        const f = first.values;
        const diffs = [
          f.name !== values.name && "name",
          f.categoryId !== values.categoryId && "category",
          f.brand !== values.brand && "brand",
          f.audience !== values.audience && "audience",
          f.optionAxis !== values.optionAxis && "colourway grouping",
        ].filter(Boolean);
        if (diffs.length) {
          issues.push({
            field: "product_key",
            severity: "warning",
            message: `Product details (${diffs.join(", ")}) differ from row ${first.row.rowNumber}; the product is created from row ${first.row.rowNumber}.`,
          });
        }
      }
    }
    results.push({ id: row.id, status: statusOf(issues), issues });
  }
  return results;
}
