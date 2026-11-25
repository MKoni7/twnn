import { z } from "zod";

// Single TypeScript source for every enum value list. Database CHECK constraints
// mirror these arrays exactly (docs/DATABASE.md § Conventions); change both together.

const e = <const T extends readonly [string, ...string[]]>(values: T) => ({ values, schema: z.enum(values) });

// Catalogue
export const AUDIENCE = e(["men", "women", "unisex"]);
export const PRODUCT_STATUS = e(["draft", "active", "inactive", "archived"]);
export const BULK_CLASS = e(["compact", "normal", "bulky"]);
export const PRODUCT_SHIPPING_CLASS = e(["standard", "priority_only"]);
export const VALUE_TIER = e(["basic", "standard", "strong_value", "premium_opportunity"]);
export const AVAILABILITY = e(["available", "check_availability", "unavailable"]);
/** What a product's tiers mean to the customer (D-D38). */
export const OPTION_AXIS = e(["quality", "colour"]);
export const SUPPLIER_PLATFORM = e(["yupoo", "taobao", "weidian", "1688", "direct", "other"]);
export const SOURCE_ROLE = e(["primary", "backup"]);
export const SAVINGS_INDICATOR = e(["strong", "moderate", "weak", "unknown"]);

// Customers and custom requests
export const PREFERRED_CONTACT = e(["sms", "whatsapp", "email"]);
export const BUDGET_BUCKET = e(["under_50", "50_100", "100_150", "150_250", "250_plus", "no_strict"]);
export const CUSTOM_REQUEST_STATUS = e([
  "new",
  "reviewing",
  "need_more_info",
  "found_option",
  "accepted",
  "cannot_source",
  "converted",
  "closed",
]);

// Orders (docs/ORDER_LIFECYCLE.md §2–3)
export const ORDER_STATUS = e([
  "request_submitted",
  "quote_confirmed",
  "awaiting_payment",
  "paid",
  "ready",
  "completed",
  "cancelled",
  "quote_expired",
]);
export const ORDER_SHIPPING_CLASS = e(["standard", "priority"]);
export const QUOTE_ACCEPTED_VIA = e(["tracking_link", "admin_recorded"]);
export const DELIVERY_METHOD = e(["pickup", "delivery", "undecided"]);
/** Declared in progression order; `cancelled`/`refunded` are terminal and excluded from "least advanced". */
export const ITEM_FULFILLMENT_STATUS = e([
  "pending",
  "queued",
  "purchased",
  "seller_processing",
  "at_warehouse",
  "awaiting_consolidation",
  "in_transit",
  "arrived",
  "cancelled",
  "refunded",
]);
export const WEIGHT_SOURCE = e(["actual", "variant", "product", "category"]);
export const TOKEN_CREATED_BY = e(["system", "admin"]);
export const ORDER_EVENT_TYPE = e([
  "status_change",
  "item_status_change",
  "quote_confirmed",
  "quote_accepted",
  "payment_recorded",
  "note",
  "token_regenerated",
  "email_sent",
  "adjustment",
]);
export const ACTOR = e(["system", "admin", "customer"]);
/** Placeholder list until D-O11 is answered (D-P10). */
export const PAYMENT_METHOD = e(["etransfer", "cash", "other"]);
export const ADJUSTMENT_KIND = e(["discount", "fee", "refund", "other"]);

// Purchasing, warehouse, hauls
export const BATCH_STATUS = e(["open", "purchasing", "purchased", "closed"]);
export const SUPPLIER_ORDER_STATUS = e(["pending", "ordered", "shipped_domestic", "received"]);
export const DOMESTIC_ALLOCATION_METHOD = e(["proportional", "equal"]);
export const BATCH_ITEM_STATUS = e(["queued", "ordered", "seller_processing", "received", "cancelled"]);
export const WAREHOUSE_ITEM_STATUS = e(["awaiting_arrival", "arrived", "qc_issue", "ready", "in_haul", "shipped", "returned"]);
export const ROUTE_CLASS = e(["economy", "standard_air", "priority"]);
export const HAUL_STATUS = e(["draft", "packing", "shipped", "in_transit", "arrived", "closed"]);
export const COST_CURRENCY = e(["CNY", "USD"]);

// Reviews
export const FIT_FEEDBACK = e(["runs_small", "true_to_size", "runs_large", "not_applicable"]);
export const REVIEW_STATUS = e(["pending", "approved", "rejected"]);

// Imports (docs/IMPORTS.md)
export const IMPORT_FILE_TYPE = e(["csv", "xlsx"]);
export const IMPORT_BATCH_STATUS = e(["parsing", "review", "publishing", "completed", "failed"]);
export const IMPORT_ROW_STATUS = e(["valid", "warning", "error", "published", "skipped"]);
export const ISSUE_SEVERITY = e(["warning", "error"]);

// Email (docs/EMAIL.md)
export const EMAIL_TEMPLATE = e([
  "order_request_received",
  "quote_confirmed",
  "payment_received",
  "status_update",
  "haul_shipped",
  "order_ready",
  "review_request",
  "tracking_link",
  "custom_request_received",
]);
export const EMAIL_STATUS = e(["queued", "sent", "failed", "skipped"]);

export type Audience = z.infer<typeof AUDIENCE.schema>;
export type ProductStatus = z.infer<typeof PRODUCT_STATUS.schema>;
export type BulkClass = z.infer<typeof BULK_CLASS.schema>;
export type ProductShippingClass = z.infer<typeof PRODUCT_SHIPPING_CLASS.schema>;
export type ValueTier = z.infer<typeof VALUE_TIER.schema>;
export type Availability = z.infer<typeof AVAILABILITY.schema>;
export type SupplierPlatform = z.infer<typeof SUPPLIER_PLATFORM.schema>;
export type SourceRole = z.infer<typeof SOURCE_ROLE.schema>;
export type SavingsIndicator = z.infer<typeof SAVINGS_INDICATOR.schema>;
export type PreferredContact = z.infer<typeof PREFERRED_CONTACT.schema>;
export type BudgetBucket = z.infer<typeof BUDGET_BUCKET.schema>;
export type CustomRequestStatus = z.infer<typeof CUSTOM_REQUEST_STATUS.schema>;
export type OrderStatus = z.infer<typeof ORDER_STATUS.schema>;
export type OrderShippingClass = z.infer<typeof ORDER_SHIPPING_CLASS.schema>;
export type QuoteAcceptedVia = z.infer<typeof QUOTE_ACCEPTED_VIA.schema>;
export type DeliveryMethod = z.infer<typeof DELIVERY_METHOD.schema>;
export type ItemFulfillmentStatus = z.infer<typeof ITEM_FULFILLMENT_STATUS.schema>;
export type WeightSource = z.infer<typeof WEIGHT_SOURCE.schema>;
export type TokenCreatedBy = z.infer<typeof TOKEN_CREATED_BY.schema>;
export type OrderEventType = z.infer<typeof ORDER_EVENT_TYPE.schema>;
export type Actor = z.infer<typeof ACTOR.schema>;
export type PaymentMethod = z.infer<typeof PAYMENT_METHOD.schema>;
export type AdjustmentKind = z.infer<typeof ADJUSTMENT_KIND.schema>;
export type BatchStatus = z.infer<typeof BATCH_STATUS.schema>;
export type SupplierOrderStatus = z.infer<typeof SUPPLIER_ORDER_STATUS.schema>;
export type DomesticAllocationMethod = z.infer<typeof DOMESTIC_ALLOCATION_METHOD.schema>;
export type BatchItemStatus = z.infer<typeof BATCH_ITEM_STATUS.schema>;
export type WarehouseItemStatus = z.infer<typeof WAREHOUSE_ITEM_STATUS.schema>;
export type RouteClass = z.infer<typeof ROUTE_CLASS.schema>;
export type HaulStatus = z.infer<typeof HAUL_STATUS.schema>;
export type CostCurrency = z.infer<typeof COST_CURRENCY.schema>;
export type FitFeedback = z.infer<typeof FIT_FEEDBACK.schema>;
export type ReviewStatus = z.infer<typeof REVIEW_STATUS.schema>;
export type ImportFileType = z.infer<typeof IMPORT_FILE_TYPE.schema>;
export type ImportBatchStatus = z.infer<typeof IMPORT_BATCH_STATUS.schema>;
export type ImportRowStatus = z.infer<typeof IMPORT_ROW_STATUS.schema>;
export type IssueSeverity = z.infer<typeof ISSUE_SEVERITY.schema>;
export type EmailTemplate = z.infer<typeof EMAIL_TEMPLATE.schema>;
export type EmailStatus = z.infer<typeof EMAIL_STATUS.schema>;
