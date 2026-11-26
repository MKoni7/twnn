import { z } from "zod";

// Admin inputs that have no frozen contract in src/contracts/inputs.ts (recorded as a Contract Request
// in the M3-BE-B report). Same conventions: trimmed, bounded, strict.

export const ImageAltInput = z.strictObject({ imageId: z.uuid(), alt: z.string().trim().min(1).max(200) });
export const ImageDeleteInput = z.strictObject({ imageId: z.uuid() });
export const ImageReorderInput = z.strictObject({ productId: z.uuid(), orderedImageIds: z.array(z.uuid()).min(1).max(500) });

export const BulkStatusInput = z.strictObject({
  productIds: z.array(z.uuid()).min(1).max(200),
  status: z.enum(["active", "inactive"]),
});

export const SupplierArchiveInput = z.strictObject({ id: z.uuid(), archived: z.boolean() });

export const DeactivateSourceInput = z.strictObject({ id: z.uuid() });

export const ProductListFilter = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(["draft", "active", "inactive", "archived"]).optional(),
  categoryId: z.uuid().optional(),
  verified: z.boolean().optional(),
  missing: z.enum(["weight", "image", "price"]).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
export type ProductListFilter = z.infer<typeof ProductListFilter>;

/** Unsaved tier form values for the live engine panel. Money as typed text. */
export const EnginePreviewInput = z.strictObject({
  costCny: z.string().trim().regex(/^\d{1,7}(\.\d{1,2})?$/),
  domesticCny: z.string().trim().regex(/^\d{1,7}(\.\d{1,2})?$/),
  valueTier: z.enum(["basic", "standard", "strong_value", "premium_opportunity"]),
  manualOverridePrice: z.string().trim().regex(/^\d{1,7}(\.\d{1,2})?$/).nullable(),
  comparableRetail: z.string().trim().regex(/^\d{1,7}(\.\d{1,2})?$/).nullable(),
  /** Existing product (for the saved actual/estimated weight and category) or a draft category + weight. */
  productId: z.uuid().nullable(),
  categoryId: z.uuid().nullable(),
  estimatedWeightG: z.coerce.number().int().min(1).max(50000).nullable(),
});
export type EnginePreviewInput = z.infer<typeof EnginePreviewInput>;

/** Cover picker: "product" puts the photo first overall (and its colour first on colourway products); "tier" makes it its colour's thumbnail. */
export const CoverImageInput = z.strictObject({ productId: z.uuid(), imageId: z.uuid(), scope: z.enum(["product", "tier"]) });

/** Compact colour rows (D-D38): rename a colour, or show it first (its first photo becomes the product cover). */
export const TierRenameInput = z.strictObject({ productId: z.uuid(), tierId: z.uuid(), displayName: z.string().trim().min(1).max(80) });
export const TierLeadInput = z.strictObject({ productId: z.uuid(), tierId: z.uuid() });
