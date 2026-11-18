import { composeName, DETAILS, FITS, ITEM_TYPES, normalizeSizes, uniqueProductKey } from "@/lib/product-naming";
import { cleanLine, type NormalizedRow, splitRefs } from "./normalize";

// Pure half of AI suggestions (D-D35): what the model may answer, and how an answer changes a row.
// Kept free of I/O so the merge rules are unit-tested without calling the API.

export const NONE = "none";

/** The fields asked of the model. Enums keep every name on the shared scheme (src/lib/product-naming.ts). */
export type Suggestion = {
  item_type: (typeof ITEM_TYPES)[number] | "unknown";
  fit: (typeof FITS)[number] | typeof NONE;
  detail: (typeof DETAILS)[number] | typeof NONE;
  /** One of the category labels offered ("Tops / Hoodies"), or "none". */
  category: string;
  sizes: string[];
  colours: string[];
  /** Brand or logo text visible on the product or its tags, as written; "" when none. */
  visible_brand: string;
};

/** "Tops / Hoodies" -> category "Tops", subcategory "Hoodies"; "Bags" -> category "Bags". */
export type CategoryChoice = { label: string; category: string; subcategory: string };

const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase());

/**
 * Merges a suggestion into a row. The name is always rebuilt (that is the point, and only rows not yet suggested
 * reach this); every other field is filled only when empty, so nothing the admin typed is overwritten.
 */
export function applySuggestion(
  row: NormalizedRow,
  s: Suggestion,
  ctx: { rowNumber: number; categories: readonly CategoryChoice[] },
): { normalized: NormalizedRow; changed: string[] } {
  const out: NormalizedRow = { ...row };
  const changed: string[] = [];
  const set = (k: keyof NormalizedRow, v: string) => {
    if (!v || out[k] === v) return;
    out[k] = v;
    changed.push(k);
  };

  if (s.item_type !== "unknown") {
    const name = composeName({ fit: s.fit === NONE ? "" : s.fit, detail: s.detail === NONE ? "" : s.detail, type: s.item_type });
    if (name && name !== row.product_name) {
      if (!row.source_title && row.product_name) set("source_title", row.product_name);
      set("product_name", name);
      if (!row.product_key) set("product_key", uniqueProductKey(name, row.private_source_url, ctx.rowNumber));
    }
  }

  if (!row.category) {
    const cat = ctx.categories.find((c) => c.label === s.category);
    if (cat) {
      set("category", cat.category);
      if (cat.subcategory) set("subcategory", cat.subcategory);
    }
  }

  if (!row.size_options) set("size_options", normalizeSizes(s.sizes).join("|"));

  if (!row.colour_options) {
    const colours = [...new Set(s.colours.map((c) => titleCase(cleanLine(c, 30))).filter(Boolean))].slice(0, 12);
    // A single colour is not an option to choose from.
    if (colours.length > 1) set("colour_options", colours.join("|"));
  }

  // A visible brand goes into the brand field, which makes the legitimate-goods attestation required before
  // the product can go live (D-21). The name never carries it.
  if (!row.brand) set("brand", cleanLine(s.visible_brand, 100));

  set("ai_suggested", "yes");
  return { normalized: out, changed };
}

/** Category labels offered to the model, built from active categories ("Parent / Child" for children). */
export function categoryChoices(cats: readonly { id: string; name: string; parentId: string | null; active: boolean }[]): CategoryChoice[] {
  const byId = new Map(cats.map((c) => [c.id, c]));
  return cats
    .filter((c) => c.active)
    .map((c) => {
      const parent = c.parentId ? byId.get(c.parentId) : undefined;
      return parent
        ? { label: `${parent.name} / ${c.name}`, category: parent.name, subcategory: c.name }
        : { label: c.name, category: c.name, subcategory: "" };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Upload keys of the row's own photos (not https refs), in order, at most `max`. */
export function photoRefs(row: NormalizedRow, max: number): string[] {
  return splitRefs(row.image_refs)
    .filter((ref) => !ref.includes("://"))
    .slice(0, max)
    .map((ref) => ref.toLowerCase());
}
