import "server-only";
import { index, integer, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { products } from "./catalogue";
import { createdAt, pk } from "./helpers";
import { importBatches } from "./reviews-imports-email";

/**
 * 🔒 Bulk image uploads for one import batch (D-D19). The three WebP widths already live in the PUBLIC
 * bucket under `storage_key`; a publish claims an image for exactly one product via `product_id`.
 * Matching is by the (case-insensitive) original file name, which is never used in storage keys.
 */
export const importImages = pgTable(
  "import_images",
  {
    id: pk(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => importBatches.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    /** Lower-cased file name; unique per batch (re-uploading replaces). */
    fileKey: text("file_key").notNull(),
    storageKey: text("storage_key").notNull().unique(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("import_images_batch_file_uq").on(t.batchId, t.fileKey), index("import_images_batch_idx").on(t.batchId)],
).enableRLS();
