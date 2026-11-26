// Pure ordering rules for the admin cover picker. Customers see: the product's first photo on the shop card; the
// first colour's first photo when the product page opens; each colour's first photo as its swatch (D-D38).

export type OrderedImage = { id: string; tierId: string | null };

/**
 * New photo order. "product": the photo goes first overall. "tier": it takes the place of its colour's current first
 * photo (so it becomes that colour's thumbnail without changing which photo leads overall, unless that colour leads).
 * A photo without a colour is treated as "product". Unknown id: order unchanged.
 */
export function coverOrder(images: OrderedImage[], imageId: string, scope: "product" | "tier"): string[] {
  const ids = images.map((i) => i.id);
  const img = images.find((i) => i.id === imageId);
  if (!img) return ids;
  const rest = images.filter((i) => i.id !== imageId);
  if (scope === "product" || img.tierId === null) return [imageId, ...rest.map((i) => i.id)];
  const first = images.find((i) => i.tierId === img.tierId)!;
  if (first.id === imageId) return ids;
  const out = rest.map((i) => i.id);
  out.splice(out.indexOf(first.id), 0, imageId);
  return out;
}

/** Tier order with `tierId` first and the others in their current order. */
export function leadTierOrder(tierIds: string[], tierId: string): string[] {
  return tierIds.includes(tierId) ? [tierId, ...tierIds.filter((t) => t !== tierId)] : tierIds;
}
