import "server-only";
import { sql } from "drizzle-orm";
import { type AnyPgColumn, check, index, integer, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { BUDGET_BUCKET, CUSTOM_REQUEST_STATUS, PREFERRED_CONTACT } from "../../contracts/enums";
import { categories, products } from "./catalogue";
import { createdAt, enumCheck, nonNegative, pk, tstz, updatedAt } from "./helpers";

/** 🔒 */
export const customers = pgTable(
  "customers",
  {
    id: pk(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    email: text("email"),
    /** lower(trim(email)); matching key. */
    emailNormalized: text("email_normalized"),
    phone: text("phone"),
    /** E.164; matching key. */
    phoneE164: text("phone_e164"),
    preferredContact: text("preferred_contact").notNull().default("email"),
    instagram: text("instagram"),
    notes: text("notes"),
    mergedIntoId: uuid("merged_into_id").references((): AnyPgColumn => customers.id),
    /** Set when an admin erased the customer's PII (D-P5); the contact-present rule no longer applies. */
    piiDeletedAt: tstz("pii_deleted_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    enumCheck("customers_preferred_contact_chk", t.preferredContact, PREFERRED_CONTACT.values),
    check("customers_contact_present_chk", sql`${t.email} is not null or ${t.phone} is not null or ${t.piiDeletedAt} is not null`),
    uniqueIndex("customers_email_normalized_uq")
      .on(t.emailNormalized)
      .where(sql`${t.emailNormalized} is not null`),
    uniqueIndex("customers_phone_e164_uq")
      .on(t.phoneE164)
      .where(sql`${t.phoneE164} is not null`),
  ],
).enableRLS();

/** 🔒 */
export const customRequests = pgTable(
  "custom_requests",
  {
    id: pk(),
    /** Public short code. */
    reference: text("reference").notNull().unique(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    itemName: text("item_name").notNull(),
    link: text("link"),
    categoryId: uuid("category_id").references(() => categories.id),
    size: text("size"),
    colour: text("colour"),
    qualityPreference: text("quality_preference"),
    budgetBucket: text("budget_bucket"),
    notes: text("notes"),
    /** Contact details exactly as submitted (D-D18) */
    contactFirstName: text("contact_first_name"),
    contactLastName: text("contact_last_name"),
    contactEmail: text("contact_email"),
    contactEmailNormalized: text("contact_email_normalized"),
    contactPhone: text("contact_phone"),
    contactPhoneE164: text("contact_phone_e164"),
    contactPreferred: text("contact_preferred"),
    contactInstagram: text("contact_instagram"),
    status: text("status").notNull().default("new"),
    convertedProductId: uuid("converted_product_id").references(() => products.id),
    adminNotes: text("admin_notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    enumCheck("custom_requests_budget_bucket_chk", t.budgetBucket, BUDGET_BUCKET.values),
    enumCheck("custom_requests_status_chk", t.status, CUSTOM_REQUEST_STATUS.values),
    index("custom_requests_status_idx").on(t.status),
    index("custom_requests_customer_idx").on(t.customerId),
  ],
).enableRLS();

/** 🔒 Private bucket keys. */
export const customRequestImages = pgTable(
  "custom_request_images",
  {
    id: pk(),
    customRequestId: uuid("custom_request_id")
      .notNull()
      .references(() => customRequests.id, { onDelete: "cascade" }),
    storageKey: text("storage_key").notNull(),
    mime: text("mime").notNull(),
    bytes: integer("bytes").notNull(),
    width: integer("width"),
    height: integer("height"),
    createdAt: createdAt(),
  },
  (t) => [nonNegative("custom_request_images_bytes_chk", t.bytes), index("custom_request_images_request_idx").on(t.customRequestId)],
).enableRLS();
