import "server-only";
import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, jsonb, numeric, pgSequence, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import {
  ACTOR,
  ADJUSTMENT_KIND,
  DELIVERY_METHOD,
  ITEM_FULFILLMENT_STATUS,
  ORDER_EVENT_TYPE,
  ORDER_SHIPPING_CLASS,
  ORDER_STATUS,
  PAYMENT_METHOD,
  QUOTE_ACCEPTED_VIA,
  TOKEN_CREATED_BY,
  VALUE_TIER,
  WEIGHT_SOURCE,
} from "../../contracts/enums";
import { productQualityTiers, productSources, productVariants, products } from "./catalogue";
import { customers } from "./customers";
import { bytea, createdAt, enumCheck, money, nonNegative, pk, tstz, updatedAt } from "./helpers";
import { admins, settingsVersions } from "./system";

/** Public, sequential order numbers start at 1001 (docs/DATABASE.md § orders). */
export const orderNumberSeq = pgSequence("order_number_seq", { startWith: 1001, increment: 1 });

/** 🔒 The public tracking page reads a projected subset through the token. */
export const orders = pgTable(
  "orders",
  {
    id: pk(),
    number: bigint("number", { mode: "number" })
      .notNull()
      .unique()
      .default(sql`nextval('order_number_seq')`),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    status: text("status").notNull().default("request_submitted"),
    shippingClass: text("shipping_class").notNull().default("standard"),
    quoteRevision: integer("quote_revision").notNull().default(0),
    quoteConfirmedAt: tstz("quote_confirmed_at"),
    quoteExpiresAt: tstz("quote_expires_at"),
    quoteAcceptedAt: tstz("quote_accepted_at"),
    quoteAcceptedRevision: integer("quote_accepted_revision"),
    quoteAcceptedVia: text("quote_accepted_via"),
    paidAt: tstz("paid_at"),
    completedAt: tstz("completed_at"),
    cancelledAt: tstz("cancelled_at"),
    cancelReason: text("cancel_reason"),

    // Estimate snapshot at submission.
    estSubtotalCents: money("est_subtotal_cents").notNull(),
    estLogisticsCents: money("est_logistics_cents").notNull(),
    estTotalCents: money("est_total_cents").notNull(),
    estWeightG: integer("est_weight_g").notNull(),
    settingsVersionId: money("settings_version_id")
      .notNull()
      .references(() => settingsVersions.id),

    // Quote snapshot (current revision). Null until the first quote is confirmed.
    quotedSubtotalCents: money("quoted_subtotal_cents"),
    quotedLogisticsCents: money("quoted_logistics_cents"),
    /** Signed. */
    adjustmentsTotalCents: money("adjustments_total_cents").notNull().default(0),
    quotedTotalCents: money("quoted_total_cents"),
    /** 🔒 profit figures are signed. */
    estFreightCostCents: money("est_freight_cost_cents"),
    expectedProductProfitCents: money("expected_product_profit_cents"),
    expectedShippingProfitCents: money("expected_shipping_profit_cents"),
    expectedGrossProfitCents: money("expected_gross_profit_cents"),

    // Actual profit snapshot (null until completion).
    actualRevenueCents: money("actual_revenue_cents"),
    actualAcquisitionCents: money("actual_acquisition_cents"),
    actualFreightCents: money("actual_freight_cents"),
    actualServicesCents: money("actual_services_cents"),
    actualOtherCostsCents: money("actual_other_costs_cents"),
    actualGrossProfitCents: money("actual_gross_profit_cents"),

    customerNote: text("customer_note"),
    /** Contact details exactly as submitted (D-D18): emails and Track Order use these, never customers.* */
    contactFirstName: text("contact_first_name"),
    contactLastName: text("contact_last_name"),
    contactEmail: text("contact_email"),
    contactEmailNormalized: text("contact_email_normalized"),
    contactPhone: text("contact_phone"),
    contactPhoneE164: text("contact_phone_e164"),
    contactPreferred: text("contact_preferred"),
    contactInstagram: text("contact_instagram"),
    adminNotes: text("admin_notes"),
    deliveryMethod: text("delivery_method").notNull().default("undecided"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    enumCheck("orders_status_chk", t.status, ORDER_STATUS.values),
    enumCheck("orders_shipping_class_chk", t.shippingClass, ORDER_SHIPPING_CLASS.values),
    enumCheck("orders_quote_accepted_via_chk", t.quoteAcceptedVia, QUOTE_ACCEPTED_VIA.values),
    enumCheck("orders_delivery_method_chk", t.deliveryMethod, DELIVERY_METHOD.values),
    nonNegative("orders_quote_revision_chk", t.quoteRevision),
    nonNegative("orders_est_subtotal_chk", t.estSubtotalCents),
    nonNegative("orders_est_logistics_chk", t.estLogisticsCents),
    nonNegative("orders_est_total_chk", t.estTotalCents),
    nonNegative("orders_est_weight_chk", t.estWeightG),
    nonNegative("orders_quoted_subtotal_chk", t.quotedSubtotalCents),
    nonNegative("orders_quoted_logistics_chk", t.quotedLogisticsCents),
    nonNegative("orders_quoted_total_chk", t.quotedTotalCents),
    nonNegative("orders_est_freight_cost_chk", t.estFreightCostCents),
    index("orders_status_idx").on(t.status),
    index("orders_customer_idx").on(t.customerId),
  ],
).enableRLS();

/** 🔒 Raw token is never stored. */
export const orderAccessTokens = pgTable(
  "order_access_tokens",
  {
    id: pk(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id),
    /** SHA-256 of the 32-byte token. */
    tokenHash: bytea("token_hash").notNull().unique(),
    /** AES-256-GCM(raw token) = iv(12) | ciphertext | tag(16); lets emails carry the working link (D-D17). Null for legacy rows. */
    tokenCiphertext: bytea("token_ciphertext"),
    createdAt: createdAt(),
    createdBy: text("created_by").notNull().default("system"),
    revokedAt: tstz("revoked_at"),
    lastUsedAt: tstz("last_used_at"),
  },
  (t) => [
    enumCheck("order_access_tokens_created_by_chk", t.createdBy, TOKEN_CREATED_BY.values),
    check("order_access_tokens_hash_len_chk", sql`octet_length(${t.tokenHash}) = 32`),
    uniqueIndex("order_access_tokens_one_active_uq")
      .on(t.orderId)
      .where(sql`${t.revokedAt} is null`),
  ],
).enableRLS();

/**
 * 🔒 Pricing snapshot columns are frozen once the order is paid (trigger).
 * Mutable after payment: fulfillment_status, fulfillment_updated_at, cancelled_reason.
 */
export const orderItems = pgTable(
  "order_items",
  {
    id: pk(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id),
    lineNo: integer("line_no").notNull(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    tierId: uuid("tier_id")
      .notNull()
      .references(() => productQualityTiers.id),
    variantId: uuid("variant_id").references(() => productVariants.id),
    quantity: integer("quantity").notNull(),

    // Snapshot, shown on the tracking page.
    productName: text("product_name").notNull(),
    tierDisplayName: text("tier_display_name").notNull(),
    size: text("size"),
    colour: text("colour"),
    imageKey: text("image_key"),
    unitPriceCents: money("unit_price_cents").notNull(),
    lineTotalCents: money("line_total_cents").notNull(),

    // Snapshot, private.
    recommendedUnitPriceCents: money("recommended_unit_price_cents"),
    estUnitCostFen: money("est_unit_cost_fen"),
    estUnitDomesticFen: money("est_unit_domestic_fen"),
    pricingFxRate: numeric("pricing_fx_rate", { precision: 12, scale: 6 }),
    estUnitAcquisitionCents: money("est_unit_acquisition_cents"),
    valueTier: text("value_tier"),
    markupRate: numeric("markup_rate", { precision: 8, scale: 6 }),
    minProfitCents: money("min_profit_cents"),
    estUnitWeightG: integer("est_unit_weight_g"),
    weightSource: text("weight_source"),
    primarySourceId: uuid("primary_source_id").references(() => productSources.id),
    settingsVersionId: money("settings_version_id")
      .notNull()
      .references(() => settingsVersions.id),

    fulfillmentStatus: text("fulfillment_status").notNull().default("pending"),
    fulfillmentUpdatedAt: tstz("fulfillment_updated_at"),
    cancelledReason: text("cancelled_reason"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("order_items_quantity_chk", sql`${t.quantity} between 1 and 20`),
    enumCheck("order_items_value_tier_chk", t.valueTier, VALUE_TIER.values),
    enumCheck("order_items_weight_source_chk", t.weightSource, WEIGHT_SOURCE.values),
    enumCheck("order_items_fulfillment_status_chk", t.fulfillmentStatus, ITEM_FULFILLMENT_STATUS.values),
    nonNegative("order_items_unit_price_chk", t.unitPriceCents),
    nonNegative("order_items_line_total_chk", t.lineTotalCents),
    nonNegative("order_items_recommended_chk", t.recommendedUnitPriceCents),
    nonNegative("order_items_est_cost_chk", t.estUnitCostFen),
    nonNegative("order_items_est_domestic_chk", t.estUnitDomesticFen),
    nonNegative("order_items_est_acquisition_chk", t.estUnitAcquisitionCents),
    nonNegative("order_items_min_profit_chk", t.minProfitCents),
    nonNegative("order_items_est_weight_chk", t.estUnitWeightG),
    uniqueIndex("order_items_order_line_uq").on(t.orderId, t.lineNo),
    index("order_items_order_idx").on(t.orderId),
    index("order_items_fulfillment_status_idx").on(t.fulfillmentStatus),
  ],
).enableRLS();

/** 🔒 Customer-visible subset shown on the tracking page. */
export const orderEvents = pgTable(
  "order_events",
  {
    id: pk(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id),
    orderItemId: uuid("order_item_id").references(() => orderItems.id),
    type: text("type").notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    message: text("message"),
    customerVisible: boolean("customer_visible").notNull().default(false),
    actor: text("actor").notNull().default("system"),
    adminId: uuid("admin_id").references(() => admins.id),
    data: jsonb("data"),
    createdAt: createdAt(),
  },
  (t) => [
    enumCheck("order_events_type_chk", t.type, ORDER_EVENT_TYPE.values),
    enumCheck("order_events_actor_chk", t.actor, ACTOR.values),
    index("order_events_order_idx").on(t.orderId, t.createdAt),
  ],
).enableRLS();

/** 🔒 Full payment required before `paid` (D-04). */
export const payments = pgTable(
  "payments",
  {
    id: pk(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id),
    amountCents: money("amount_cents").notNull(),
    method: text("method").notNull(),
    reference: text("reference"),
    receivedAt: tstz("received_at").notNull().defaultNow(),
    recordedBy: uuid("recorded_by").references(() => admins.id),
    notes: text("notes"),
    createdAt: createdAt(),
  },
  (t) => [
    enumCheck("payments_method_chk", t.method, PAYMENT_METHOD.values),
    nonNegative("payments_amount_chk", t.amountCents),
    index("payments_order_idx").on(t.orderId),
  ],
).enableRLS();

/** 🔒 `amount_cents` is signed (negative reduces the customer total). */
export const orderAdjustments = pgTable(
  "order_adjustments",
  {
    id: pk(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id),
    orderItemId: uuid("order_item_id").references(() => orderItems.id),
    kind: text("kind").notNull(),
    amountCents: money("amount_cents").notNull(),
    reason: text("reason").notNull(),
    customerVisible: boolean("customer_visible").notNull().default(false),
    quoteRevision: integer("quote_revision"),
    createdBy: uuid("created_by").references(() => admins.id),
    createdAt: createdAt(),
  },
  (t) => [enumCheck("order_adjustments_kind_chk", t.kind, ADJUSTMENT_KIND.values), index("order_adjustments_order_idx").on(t.orderId)],
).enableRLS();
