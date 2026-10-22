import "server-only";
import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { EMAIL_STATUS, EMAIL_TEMPLATE, FIT_FEEDBACK, IMPORT_BATCH_STATUS, IMPORT_FILE_TYPE, IMPORT_ROW_STATUS, REVIEW_STATUS } from "../../contracts/enums";
import { products } from "./catalogue";
import { customRequests } from "./customers";
import { createdAt, enumCheck, money, nonNegative, pk, tstz, updatedAt } from "./helpers";
import { orderItems, orders } from "./orders";
import { admins, settingsVersions } from "./system";

/** 🔒 Approved rows are projected publicly. Trigger: item's order is completed and item not cancelled/refunded. */
export const reviews = pgTable(
  "reviews",
  {
    id: pk(),
    orderItemId: uuid("order_item_id")
      .notNull()
      .unique()
      .references(() => orderItems.id),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    stars: integer("stars").notNull(),
    qualityRating: integer("quality_rating").notNull(),
    valueRating: integer("value_rating").notNull(),
    fitFeedback: text("fit_feedback").notNull().default("not_applicable"),
    text: text("text"),
    /** First name + last initial, generated at submission. */
    displayName: text("display_name").notNull(),
    status: text("status").notNull().default("pending"),
    moderatedBy: uuid("moderated_by").references(() => admins.id),
    moderatedAt: tstz("moderated_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("reviews_stars_chk", sql`${t.stars} between 1 and 5`),
    check("reviews_quality_rating_chk", sql`${t.qualityRating} between 1 and 5`),
    check("reviews_value_rating_chk", sql`${t.valueRating} between 1 and 5`),
    enumCheck("reviews_fit_feedback_chk", t.fitFeedback, FIT_FEEDBACK.values),
    enumCheck("reviews_status_chk", t.status, REVIEW_STATUS.values),
    index("reviews_product_status_idx").on(t.productId, t.status),
  ],
).enableRLS();

/** 🔒 Private until approved; copied to the public bucket on approval. */
export const reviewImages = pgTable(
  "review_images",
  {
    id: pk(),
    reviewId: uuid("review_id")
      .notNull()
      .references(() => reviews.id, { onDelete: "cascade" }),
    storageKey: text("storage_key").notNull(),
    publicKey: text("public_key"),
    createdAt: createdAt(),
  },
  (t) => [index("review_images_review_idx").on(t.reviewId)],
).enableRLS();

/** 🔒 docs/IMPORTS.md § Data model. */
export const importBatches = pgTable(
  "import_batches",
  {
    id: pk(),
    fileKey: text("file_key").notNull(),
    fileName: text("file_name").notNull(),
    fileType: text("file_type").notNull(),
    status: text("status").notNull().default("parsing"),
    rowCount: integer("row_count").notNull().default(0),
    createdBy: uuid("created_by").references(() => admins.id),
    settingsVersionId: money("settings_version_id").references(() => settingsVersions.id),
    createdAt: createdAt(),
    completedAt: tstz("completed_at"),
  },
  (t) => [
    enumCheck("import_batches_file_type_chk", t.fileType, IMPORT_FILE_TYPE.values),
    enumCheck("import_batches_status_chk", t.status, IMPORT_BATCH_STATUS.values),
    nonNegative("import_batches_row_count_chk", t.rowCount),
  ],
).enableRLS();

export const importRows = pgTable(
  "import_rows",
  {
    id: pk(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => importBatches.id, { onDelete: "cascade" }),
    rowNumber: integer("row_number").notNull(),
    raw: jsonb("raw").notNull(),
    normalized: jsonb("normalized"),
    /** `[{ field, severity, message }]` */
    issues: jsonb("issues").notNull().default(sql`'[]'::jsonb`),
    status: text("status").notNull().default("valid"),
    selected: boolean("selected").notNull().default(false),
    productId: uuid("product_id").references(() => products.id),
  },
  (t) => [
    enumCheck("import_rows_status_chk", t.status, IMPORT_ROW_STATUS.values),
    uniqueIndex("import_rows_batch_row_uq").on(t.batchId, t.rowNumber),
  ],
).enableRLS();

/** 🔒 Every send is recorded; to_email_hash only (no addresses stored). */
export const emailLog = pgTable(
  "email_log",
  {
    id: pk(),
    template: text("template").notNull(),
    orderId: uuid("order_id").references(() => orders.id),
    customRequestId: uuid("custom_request_id").references(() => customRequests.id),
    toEmailHash: text("to_email_hash").notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    resendId: text("resend_id"),
    status: text("status").notNull().default("queued"),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [
    enumCheck("email_log_template_chk", t.template, EMAIL_TEMPLATE.values),
    enumCheck("email_log_status_chk", t.status, EMAIL_STATUS.values),
    index("email_log_order_idx").on(t.orderId),
  ],
).enableRLS();
