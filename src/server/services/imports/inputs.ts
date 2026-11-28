import "server-only";
import { z } from "zod";

// Admin-only import inputs that the frozen contracts do not cover (precedent: catalogue-inputs.ts, D-D16).
// ImportRowEditInput / ImportSelectInput / ImportPublishInput come from src/contracts/inputs.ts.

export const BatchIdInput = z.strictObject({ batchId: z.uuid() });
export const ImportRowDeleteInput = z.strictObject({ batchId: z.uuid(), rowId: z.uuid() });

export const SelectAllValidInput = z.strictObject({ batchId: z.uuid(), selected: z.boolean() });

/** Rewrites one unresolved name across the batch: a category (to an existing category) or a supplier (existing name, or create). */
export const MapValueInput = z.discriminatedUnion("field", [
  z.strictObject({ batchId: z.uuid(), field: z.literal("category"), from: z.string().trim().max(200), fromSub: z.string().trim().max(200).default(""), categoryId: z.uuid() }),
  z.strictObject({
    batchId: z.uuid(),
    field: z.literal("supplier"),
    from: z.string().trim().min(1).max(200),
    /** An existing supplier id, or "create" to create a supplier with the file's name on publish. */
    to: z.union([z.uuid(), z.literal("create")]),
  }),
]);

export const RowListFilter = z.object({
  batchId: z.uuid(),
  status: z.enum(["valid", "warning", "error", "published", "skipped"]).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

export const IMPORT_PAGE_SIZE = 50;
export const IMPORT_MAX_IMAGES_PER_BATCH = 2000;
export const IMPORT_FILE_NAME_MAX = 200;
