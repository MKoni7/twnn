import "server-only";
import { sql } from "drizzle-orm";
import { type AnyPgColumn, boolean, check, index, integer, jsonb, pgTable, smallint, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import {
  AUDIENCE,
  AVAILABILITY,
  BULK_CLASS,
  PRODUCT_SHIPPING_CLASS,
  OPTION_AXIS,
  PRODUCT_STATUS,
  SOURCE_ROLE,
  SUPPLIER_PLATFORM,
  VALUE_TIER,
} from "../../contracts/enums";
import { createdAt, enumCheck, money, nonNegative, pk, tsvector, tstz, updatedAt } from "./helpers";
import { admins, settingsVersions } from "./system";

export const categories = pgTable(
  "categories",
  {
    id: pk(),
    // Max depth 2 enforced by trigger (custom migration).
    parentId: uuid("parent_id").references((): AnyPgColumn => categories.id),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    sortOrder: integer("sort_order").notNull().default(0),
    /** 🔒 private; null = per-product weight required (e.g. belts). */
    defaultWeightG: integer("default_weight_g"),
    defaultBulkClass: text("default_bulk_class").notNull().default("normal"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    enumCheck("categories_default_bulk_class_chk", t.defaultBulkClass, BULK_CLASS.values),
    check("categories_default_weight_g_chk", sql`${t.defaultWeightG} is null or ${t.defaultWeightG} > 0`),
    index("categories_parent_idx").on(t.parentId),
  ],
).enableRLS();

export const products = pgTable(
  "products",
  {
    id: pk(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id),
    audience: text("audience").notNull().default("unisex"),
    brand: text("brand"),
    isVerifiedQuality: boolean("is_verified_quality").notNull().default(false),
    status: text("status").notNull().default("draft"),
    bestValueCombined: boolean("best_value_combined").notNull().default(false),
    /** What the customer picks between the product's tiers: "quality" (quality tiers) or "colour" (one tier per colourway, D-D38). */
    optionAxis: text("option_axis").notNull().default("quality"),
    /**
     * Single-unit standard logistics estimate (CAD cents), precomputed by the pricing service
     * (SHIPPING_ENGINE §4) so public queries never read private weights. Null = not computable
     * (e.g. WEIGHT_MISSING); such products are not shown publicly.
     */
    standaloneLogisticsCents: money("standalone_logistics_cents"),
    publishedAt: tstz("published_at"),
    /** Maintained by trigger from name, brand and category names. */
    searchVector: tsvector("search_vector"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    enumCheck("products_audience_chk", t.audience, AUDIENCE.values),
    enumCheck("products_status_chk", t.status, PRODUCT_STATUS.values),
    enumCheck("products_option_axis_chk", t.optionAxis, OPTION_AXIS.values),
    nonNegative("products_standalone_logistics_chk", t.standaloneLogisticsCents),
    index("products_status_category_idx").on(t.status, t.categoryId),
    index("products_search_vector_idx").using("gin", t.searchVector),
    index("products_name_trgm_idx").using("gin", sql`${t.name} gin_trgm_ops`),
  ],
).enableRLS();

/** 🔒 1:1 with products. */
export const productInternal = pgTable(
  "product_internal",
  {
    productId: uuid("product_id")
      .primaryKey()
      .references(() => products.id, { onDelete: "cascade" }),
    estimatedWeightG: integer("estimated_weight_g"),
    actualWarehouseWeightG: integer("actual_warehouse_weight_g"),
    bulkClass: text("bulk_class").notNull().default("normal"),
    shippingClass: text("shipping_class").notNull().default("standard"),
    boxRemoval: boolean("box_removal").notNull().default(false),
    lastPriceCheckedAt: tstz("last_price_checked_at"),
    brandAttestedAt: tstz("brand_attested_at"),
    brandAttestedBy: uuid("brand_attested_by").references(() => admins.id),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    enumCheck("product_internal_bulk_class_chk", t.bulkClass, BULK_CLASS.values),
    enumCheck("product_internal_shipping_class_chk", t.shippingClass, PRODUCT_SHIPPING_CLASS.values),
    check("product_internal_est_weight_chk", sql`${t.estimatedWeightG} is null or ${t.estimatedWeightG} > 0`),
    check("product_internal_actual_weight_chk", sql`${t.actualWarehouseWeightG} is null or ${t.actualWarehouseWeightG} > 0`),
  ],
).enableRLS();

export const productQualityTiers = pgTable(
  "product_quality_tiers",
  {
    id: pk(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    displayName: text("display_name").notNull(),
    description: text("description").notNull().default(""),
    isCustomerFacing: boolean("is_customer_facing").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    /** Materialized effective price (CAD cents); null until priced by the engine. */
    currentPriceCents: money("current_price_cents"),
    pricedSettingsVersionId: money("priced_settings_version_id").references(() => settingsVersions.id),
    pricedAt: tstz("priced_at"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("product_quality_tiers_product_code_uq").on(t.productId, t.code),
    index("product_quality_tiers_product_idx").on(t.productId),
    nonNegative("product_quality_tiers_price_chk", t.currentPriceCents),
  ],
).enableRLS();

/** 🔒 1:1 with tiers. */
export const productTierPricing = pgTable(
  "product_tier_pricing",
  {
    tierId: uuid("tier_id")
      .primaryKey()
      .references(() => productQualityTiers.id, { onDelete: "cascade" }),
    valueTier: text("value_tier").notNull().default("standard"),
    comparableRetailCents: money("comparable_retail_cents"),
    recommendedPriceCents: money("recommended_price_cents"),
    manualOverridePriceCents: money("manual_override_price_cents"),
    overrideReason: text("override_reason"),
    /** Signed: an override below the recommended price can imply a negative margin. */
    expectedMarginCents: money("expected_margin_cents"),
    pricingInputs: jsonb("pricing_inputs"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    enumCheck("product_tier_pricing_value_tier_chk", t.valueTier, VALUE_TIER.values),
    nonNegative("product_tier_pricing_comparable_chk", t.comparableRetailCents),
    nonNegative("product_tier_pricing_recommended_chk", t.recommendedPriceCents),
    nonNegative("product_tier_pricing_override_chk", t.manualOverridePriceCents),
  ],
).enableRLS();

export const productVariants = pgTable(
  "product_variants",
  {
    id: pk(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    size: text("size"),
    colour: text("colour"),
    availability: text("availability").notNull().default("available"),
    /** 🔒 private. */
    weightOverrideG: integer("weight_override_g"),
    sortOrder: integer("sort_order").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    enumCheck("product_variants_availability_chk", t.availability, AVAILABILITY.values),
    check("product_variants_weight_chk", sql`${t.weightOverrideG} is null or ${t.weightOverrideG} > 0`),
    uniqueIndex("product_variants_product_size_colour_uq").on(t.productId, sql`coalesce(${t.size}, '')`, sql`coalesce(${t.colour}, '')`),
  ],
).enableRLS();

export const productImages = pgTable(
  "product_images",
  {
    id: pk(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    /** Key in the public bucket. */
    storageKey: text("storage_key").notNull(),
    alt: text("alt").notNull().default(""),
    width: integer("width"),
    height: integer("height"),
    sortOrder: integer("sort_order").notNull().default(0),
    tierId: uuid("tier_id").references(() => productQualityTiers.id, { onDelete: "set null" }),
    colour: text("colour"),
    createdAt: createdAt(),
  },
  (t) => [index("product_images_product_idx").on(t.productId)],
).enableRLS();

/** 🔒 */
export const suppliers = pgTable(
  "suppliers",
  {
    id: pk(),
    name: text("name").notNull(),
    platform: text("platform").notNull().default("other"),
    contact: text("contact"),
    url: text("url"),
    specialization: text("specialization"),
    reliability: smallint("reliability"),
    processingSpeedDays: integer("processing_speed_days"),
    domesticShippingNotes: text("domestic_shipping_notes"),
    qualityNotes: text("quality_notes"),
    notes: text("notes"),
    archivedAt: tstz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    enumCheck("suppliers_platform_chk", t.platform, SUPPLIER_PLATFORM.values),
    check("suppliers_reliability_chk", sql`${t.reliability} is null or ${t.reliability} between 1 and 5`),
    check("suppliers_speed_chk", sql`${t.processingSpeedDays} is null or ${t.processingSpeedDays} >= 0`),
  ],
).enableRLS();

/** 🔒 Exactly one active primary per tier (partial unique index). */
export const productSources = pgTable(
  "product_sources",
  {
    id: pk(),
    tierId: uuid("tier_id")
      .notNull()
      .references(() => productQualityTiers.id, { onDelete: "cascade" }),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id),
    role: text("role").notNull().default("primary"),
    sourceUrl: text("source_url"),
    platform: text("platform"),
    costFen: money("cost_fen").notNull(),
    estimatedDomesticFen: money("estimated_domestic_fen").notNull().default(0),
    notes: text("notes"),
    lastCheckedAt: tstz("last_checked_at"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    enumCheck("product_sources_role_chk", t.role, SOURCE_ROLE.values),
    enumCheck("product_sources_platform_chk", t.platform, SUPPLIER_PLATFORM.values),
    nonNegative("product_sources_cost_chk", t.costFen),
    nonNegative("product_sources_domestic_chk", t.estimatedDomesticFen),
    uniqueIndex("product_sources_one_active_primary_uq")
      .on(t.tierId)
      .where(sql`${t.role} = 'primary' and ${t.active}`),
    index("product_sources_supplier_idx").on(t.supplierId),
  ],
).enableRLS();

/**
 * Admin product-image uploads awaiting attachment to a product (POST /api/uploads/public-image).
 * The three WebP widths already live in the public bucket under `storage_key`; unattached uploads
 * expire (1 h) and are purged with their files.
 */
export const pendingUploads = pgTable(
  "pending_uploads",
  {
    id: pk(),
    /** Base key `product/{uuid}`; files are `{storage_key}/{width}.webp`. */
    storageKey: text("storage_key").notNull().unique(),
    /** `product` (admin, public bucket) | `request` | `review` (customer, private bucket). */
    kind: text("kind").notNull().default("product"),
    /** Review uploads: the order number the upload was made for (checked at submission). */
    scopeRef: text("scope_ref"),
    /** Size of the largest stored variant (custom_request_images.bytes). */
    bytes: integer("bytes"),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    createdBy: uuid("created_by").references(() => admins.id),
    expiresAt: tstz("expires_at").notNull(),
    consumedAt: tstz("consumed_at"),
    createdAt: createdAt(),
  },
  (t) => [index("pending_uploads_expires_idx").on(t.expiresAt), enumCheck("pending_uploads_kind_chk", t.kind, ["product", "request", "review", "warehouse"])],
).enableRLS();
