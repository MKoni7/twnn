import "server-only";
import { sql } from "drizzle-orm";
import { boolean, check, index, integer, numeric, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import {
  BATCH_ITEM_STATUS,
  BATCH_STATUS,
  COST_CURRENCY,
  DOMESTIC_ALLOCATION_METHOD,
  HAUL_STATUS,
  ROUTE_CLASS,
  SUPPLIER_ORDER_STATUS,
  WAREHOUSE_ITEM_STATUS,
} from "../../contracts/enums";
import { suppliers } from "./catalogue";
import { createdAt, enumCheck, money, nonNegative, pk, tstz, updatedAt } from "./helpers";
import { orderItems } from "./orders";

/** 🔒 Purchasing batches are separate from hauls (LOCKED). */
export const purchasingBatches = pgTable(
  "purchasing_batches",
  {
    id: pk(),
    code: text("code").notNull().unique(),
    status: text("status").notNull().default("open"),
    openedAt: tstz("opened_at").notNull().defaultNow(),
    purchasedAt: tstz("purchased_at"),
    closedAt: tstz("closed_at"),
    actualCnyToCadRate: numeric("actual_cny_to_cad_rate", { precision: 12, scale: 6 }),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    enumCheck("purchasing_batches_status_chk", t.status, BATCH_STATUS.values),
    check("purchasing_batches_rate_chk", sql`${t.actualCnyToCadRate} is null or ${t.actualCnyToCadRate} > 0`),
  ],
).enableRLS();

export const supplierOrders = pgTable(
  "supplier_orders",
  {
    id: pk(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => purchasingBatches.id),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id),
    platformOrderRef: text("platform_order_ref"),
    actualGoodsFen: money("actual_goods_fen"),
    actualDomesticFreightFen: money("actual_domestic_freight_fen"),
    domesticAllocationMethod: text("domestic_allocation_method").notNull().default("proportional"),
    status: text("status").notNull().default("pending"),
    orderedAt: tstz("ordered_at"),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    enumCheck("supplier_orders_allocation_chk", t.domesticAllocationMethod, DOMESTIC_ALLOCATION_METHOD.values),
    enumCheck("supplier_orders_status_chk", t.status, SUPPLIER_ORDER_STATUS.values),
    nonNegative("supplier_orders_goods_chk", t.actualGoodsFen),
    nonNegative("supplier_orders_domestic_chk", t.actualDomesticFreightFen),
    index("supplier_orders_batch_idx").on(t.batchId),
  ],
).enableRLS();

/** 🔒 Σ active quantity per order item ≤ order item quantity (trigger). */
export const purchasingBatchItems = pgTable(
  "purchasing_batch_items",
  {
    id: pk(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => purchasingBatches.id),
    supplierOrderId: uuid("supplier_order_id").references(() => supplierOrders.id),
    orderItemId: uuid("order_item_id")
      .notNull()
      .references(() => orderItems.id),
    quantity: integer("quantity").notNull(),
    actualUnitCostFen: money("actual_unit_cost_fen"),
    allocatedDomesticFen: money("allocated_domestic_fen"),
    status: text("status").notNull().default("queued"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("purchasing_batch_items_quantity_chk", sql`${t.quantity} > 0`),
    enumCheck("purchasing_batch_items_status_chk", t.status, BATCH_ITEM_STATUS.values),
    nonNegative("purchasing_batch_items_cost_chk", t.actualUnitCostFen),
    nonNegative("purchasing_batch_items_domestic_chk", t.allocatedDomesticFen),
    index("purchasing_batch_items_batch_idx").on(t.batchId),
    index("purchasing_batch_items_order_item_idx").on(t.orderItemId),
    index("purchasing_batch_items_supplier_order_idx").on(t.supplierOrderId),
  ],
).enableRLS();

/** 🔒 One row per physical unit. */
export const warehouseItems = pgTable(
  "warehouse_items",
  {
    id: pk(),
    orderItemId: uuid("order_item_id")
      .notNull()
      .references(() => orderItems.id),
    unitIndex: integer("unit_index").notNull(),
    purchasingBatchItemId: uuid("purchasing_batch_item_id").references(() => purchasingBatchItems.id),
    status: text("status").notNull().default("awaiting_arrival"),
    arrivedAt: tstz("arrived_at"),
    /** Actual warehouse weight, grams. */
    weightG: integer("weight_g"),
    qcNotes: text("qc_notes"),
    /** Private-bucket keys. */
    photoKeys: text("photo_keys")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    boxRemoved: boolean("box_removed").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("warehouse_items_unit_index_chk", sql`${t.unitIndex} >= 1`),
    enumCheck("warehouse_items_status_chk", t.status, WAREHOUSE_ITEM_STATUS.values),
    check("warehouse_items_weight_chk", sql`${t.weightG} is null or ${t.weightG} > 0`),
    uniqueIndex("warehouse_items_order_item_unit_uq").on(t.orderItemId, t.unitIndex),
    index("warehouse_items_status_idx").on(t.status),
  ],
).enableRLS();

/** 🔒 */
export const shippingRoutes = pgTable(
  "shipping_routes",
  {
    id: pk(),
    name: text("name").notNull(),
    routeClass: text("route_class").notNull(),
    active: boolean("active").notNull().default(true),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [enumCheck("shipping_routes_class_chk", t.routeClass, ROUTE_CLASS.values)],
).enableRLS();

/** 🔒 `final_freight_minor` = initial − refund (generated). */
export const hauls = pgTable(
  "hauls",
  {
    id: pk(),
    code: text("code").notNull().unique(),
    routeId: uuid("route_id")
      .notNull()
      .references(() => shippingRoutes.id),
    /** Snapshot of the route name at haul creation. */
    routeName: text("route_name").notNull(),
    routeClass: text("route_class").notNull(),
    status: text("status").notNull().default("draft"),
    costCurrency: text("cost_currency").notNull().default("CNY"),
    initialFreightMinor: money("initial_freight_minor").notNull().default(0),
    refundMinor: money("refund_minor").notNull().default(0),
    finalFreightMinor: money("final_freight_minor").generatedAlwaysAs(sql`initial_freight_minor - refund_minor`),
    actualFxToCadRate: numeric("actual_fx_to_cad_rate", { precision: 12, scale: 6 }),
    finalFreightCadCents: money("final_freight_cad_cents"),
    lengthCm: numeric("length_cm", { precision: 6, scale: 1 }),
    widthCm: numeric("width_cm", { precision: 6, scale: 1 }),
    heightCm: numeric("height_cm", { precision: 6, scale: 1 }),
    actualWeightG: integer("actual_weight_g"),
    chargeableWeightG: integer("chargeable_weight_g"),
    volumetricWeightG: integer("volumetric_weight_g"),
    warehouseWeightG: integer("warehouse_weight_g"),
    trackingNumber: text("tracking_number"),
    carrierTrackingUrl: text("carrier_tracking_url"),
    shippedAt: tstz("shipped_at"),
    arrivedAt: tstz("arrived_at"),
    otherDirectCostsCents: money("other_direct_costs_cents").notNull().default(0),
    notes: text("notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    enumCheck("hauls_route_class_chk", t.routeClass, ROUTE_CLASS.values),
    enumCheck("hauls_status_chk", t.status, HAUL_STATUS.values),
    enumCheck("hauls_cost_currency_chk", t.costCurrency, COST_CURRENCY.values),
    nonNegative("hauls_initial_freight_chk", t.initialFreightMinor),
    nonNegative("hauls_refund_chk", t.refundMinor),
    nonNegative("hauls_final_freight_cad_chk", t.finalFreightCadCents),
    nonNegative("hauls_other_costs_chk", t.otherDirectCostsCents),
    nonNegative("hauls_actual_weight_chk", t.actualWeightG),
    nonNegative("hauls_chargeable_weight_chk", t.chargeableWeightG),
    check("hauls_fx_rate_chk", sql`${t.actualFxToCadRate} is null or ${t.actualFxToCadRate} > 0`),
    index("hauls_status_idx").on(t.status),
  ],
).enableRLS();

export const haulServices = pgTable(
  "haul_services",
  {
    id: pk(),
    haulId: uuid("haul_id")
      .notNull()
      .references(() => hauls.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    amountMinor: money("amount_minor").notNull(),
    currency: text("currency").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    enumCheck("haul_services_currency_chk", t.currency, COST_CURRENCY.values),
    nonNegative("haul_services_amount_chk", t.amountMinor),
    index("haul_services_haul_idx").on(t.haulId),
  ],
).enableRLS();

/** 🔒 A unit is in at most one haul. */
export const haulItems = pgTable(
  "haul_items",
  {
    id: pk(),
    haulId: uuid("haul_id")
      .notNull()
      .references(() => hauls.id),
    warehouseItemId: uuid("warehouse_item_id")
      .notNull()
      .unique()
      .references(() => warehouseItems.id),
    addedAt: tstz("added_at").notNull().defaultNow(),
  },
  (t) => [index("haul_items_haul_idx").on(t.haulId)],
).enableRLS();
