import type { PublicImage, PublicProduct, PublicTier, PublicVariant } from "@/contracts/public";

type Availability = PublicVariant["availability"];

const RANK: Record<Availability, number> = { available: 2, check_availability: 1, unavailable: 0 };

export function distinct(values: (string | null)[]): string[] {
  return [...new Set(values.filter((v): v is string => v !== null))];
}

/** Tiers the customer may choose between. The selector is shown only when more than one is customer-facing. */
export function selectableTiers(tiers: PublicTier[]): { tiers: PublicTier[]; showSelector: boolean } {
  const facing = tiers.filter((t) => t.isCustomerFacing);
  if (facing.length > 1) return { tiers: facing, showSelector: true };
  return { tiers: facing.length === 1 ? facing : tiers.slice(0, 1), showSelector: false };
}

/** The variant for a complete selection (null axis = product has no such option). Undefined when incomplete or missing. */
export function resolveVariant(
  variants: PublicVariant[],
  sizes: string[],
  colours: string[],
  size: string | null,
  colour: string | null,
): PublicVariant | undefined {
  if (sizes.length > 0 && size === null) return undefined;
  if (colours.length > 0 && colour === null) return undefined;
  return variants.find((v) => v.size === (sizes.length > 0 ? size : null) && v.colour === (colours.length > 0 ? colour : null));
}

/** Best availability among variants for an option value, given the other axis choice (if made). */
export function optionAvailability(
  variants: PublicVariant[],
  axis: "size" | "colour",
  value: string,
  other: string | null,
): Availability {
  const otherAxis = axis === "size" ? "colour" : "size";
  const matches = variants.filter((v) => v[axis] === value && (other === null || v[otherAxis] === other));
  return matches.reduce<Availability>((best, v) => (RANK[v.availability] > RANK[best] ? v.availability : best), "unavailable");
}

const same = (a: string | null, b: string) => a !== null && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Images for the selected tier/colour; untagged images always apply. Falls back to all images if nothing matches. */
export function filterImages(images: PublicProduct["images"], tierId: string | null, colour: string | null): PublicImage[] {
  const filtered = images.filter((img) => (img.tierId === null || img.tierId === tierId) && (img.colour === null || colour === null || same(img.colour, colour)));
  const list = filtered.length > 0 ? filtered : images;
  // Colour-specific shots first so choosing a colour leads with it.
  return colour === null ? list : [...list].sort((a, b) => Number(same(b.colour, colour)) - Number(same(a.colour, colour)));
}
