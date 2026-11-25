import {
  composeName,
  DETAILS,
  euRangeFromTitle,
  euShoeSizes,
  FITS,
  ITEM_DEFAULTS,
  ITEM_TYPES,
  itemTypeOfName,
  normalizeSizes,
  SHOE_TYPES,
  uniqueProductKey,
} from "@/lib/product-naming";
import { cleanLine, type NormalizedRow, splitRefs } from "./normalize";
import { withCover } from "./colourways";
import { splitTitlePrice } from "./title-price";

// Pure half of AI suggestions (D-D35): what the model may answer, and how an answer changes a row.
// Kept free of I/O so the merge rules are unit-tested without calling the API.

export const NONE = "none";

/** Shape of keys made by uniqueProductKey ("oversized-hoodie-49219", "hoodie-r12"); a key the admin typed is kept. */
export const GENERATED_KEY = /^[a-z0-9-]+-(\d{1,5}|r\d+)$/;

/** The fields asked of the model. Enums keep every name on the shared scheme (src/lib/product-naming.ts). */
export type Suggestion = {
  item_type: (typeof ITEM_TYPES)[number] | "unknown";
  fit: (typeof FITS)[number] | typeof NONE;
  detail: (typeof DETAILS)[number] | typeof NONE;
  /** One of the category labels offered ("Tops / Hoodies"), or "none". */
  category: string;
  sizes: string[];
  colours: string[];
  /** The main colours of this one item ("Black / Red"): the colour name of a colourway row (D-D38). */
  colourway?: string;
  /** 1-based index of the photo that best shows the whole item: it becomes the cover. 0 = no opinion. */
  cover_photo?: number;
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
  ctx: { rowNumber: number; categories: readonly CategoryChoice[]; asked?: string[] },
): { normalized: NormalizedRow; changed: string[] } {
  let out: NormalizedRow = { ...row };
  // A colourway row (D-D38) keeps the group's name and key; the model names its colour instead.
  const colourway = row.option_axis === "colour";
  const changed: string[] = [];
  const set = (k: keyof NormalizedRow, v: string) => {
    if (!v || out[k] === v) return;
    out[k] = v;
    changed.push(k);
  };

  if (colourway) {
    const name = cleanLine(s.colourway ?? "", 80)
      .split("/")
      .map((c) => titleCase(c.trim()))
      .filter(Boolean)
      .slice(0, 3)
      .join(" / ");
    if (name) set("quality_tier", name);
  } else if (s.item_type !== "unknown") {
    const name = composeName({ fit: s.fit === NONE ? "" : s.fit, detail: s.detail === NONE ? "" : s.detail, type: s.item_type });
    if (name && name !== row.product_name) {
      if (!row.source_title && row.product_name) set("source_title", row.product_name);
      set("product_name", name);
      if (!row.product_key || GENERATED_KEY.test(row.product_key)) set("product_key", uniqueProductKey(name, row.private_source_url, ctx.rowNumber));
    }
  }

  if (!row.category) {
    const cat = ctx.categories.find((c) => c.label === s.category);
    if (cat) {
      set("category", cat.category);
      if (cat.subcategory) set("subcategory", cat.subcategory);
    }
  }

  if (!row.size_options) {
    const shoe = s.item_type !== "unknown" && SHOE_TYPES.includes(s.item_type);
    set("size_options", (shoe ? euShoeSizes(s.sizes) : normalizeSizes(s.sizes)).join("|"));
  }

  if (!row.colour_options && !colourway) {
    const colours = [...new Set(s.colours.map((c) => titleCase(cleanLine(c, 30))).filter(Boolean))].slice(0, 12);
    // A single colour is not an option to choose from.
    if (colours.length > 1) set("colour_options", colours.join("|"));
  }

  if (s.cover_photo && ctx.asked) {
    const covered = withCover(out, ctx.asked, s.cover_photo);
    if (covered.image_refs !== out.image_refs) {
      out = covered;
      changed.push("image_refs");
    }
  }

  set("ai_suggested", "yes");
  const titled = fillFromTitle(out);
  const filled = fillTypeDefaults(titled.normalized, ctx.categories, s.item_type === "unknown" ? undefined : s.item_type);
  return { normalized: filled.normalized, changed: [...changed, ...titled.changed, ...filled.changed] };
}

/**
 * Fills what the supplier's album title already says: an empty cost from a price in it ("430Y …", "￥168 …"),
 * and, for shoes, EU sizes. A shoe's size list is cut to EU sizes (charts mix US/UK/cm/EU); when fewer than 3 are
 * left, the title's range ("36-48.5") gives whole sizes. Nothing else the admin set is changed.
 */
export function fillFromTitle(row: NormalizedRow): { normalized: NormalizedRow; changed: string[] } {
  const out: NormalizedRow = { ...row };
  const changed: string[] = [];
  const title = row.source_title ?? "";
  if (!out.cny_cost && title) {
    const { cny } = splitTitlePrice(title);
    if (cny) {
      out.cny_cost = cny;
      changed.push("cny_cost");
    }
  }
  const type = itemTypeOfName(row.product_name);
  if (type && SHOE_TYPES.includes(type)) {
    const current = (out.size_options ?? "").split("|").filter(Boolean);
    let sizes = euShoeSizes(current);
    // One or two sizes picked out of a mixed chart are not the size run; the title's range is.
    if (sizes.length < 3) sizes = euRangeFromTitle(title) ?? sizes;
    const next = sizes.join("|");
    if (next !== (out.size_options ?? "")) {
      if (next) out.size_options = next;
      else delete out.size_options;
      changed.push("size_options");
    }
  }
  return { normalized: out, changed };
}

/**
 * Fills an empty weight and category from the item type the name ends with (D-D36): a typical weight, and the
 * usual category when it exists in the store (subcategory first, else the parent, else the fallback). Nothing set is overwritten.
 */
export function fillTypeDefaults(
  row: NormalizedRow,
  categories: readonly CategoryChoice[],
  /** Item type seen by the model, for names off the scheme (a colourway product's own name, D-D38). */
  hint?: (typeof ITEM_TYPES)[number],
): { normalized: NormalizedRow; changed: string[] } {
  const type = itemTypeOfName(row.product_name) ?? hint;
  if (!type) return { normalized: row, changed: [] };
  const out: NormalizedRow = { ...row };
  const changed: string[] = [];
  const { weightG, category, orElse } = ITEM_DEFAULTS[type];
  if (!out.weight_g) {
    out.weight_g = String(weightG);
    changed.push("weight_g");
  }
  if (!out.category) {
    const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" }) === 0;
    const find = ([parent, sub]: readonly [string, string?]) =>
      (sub && categories.find((c) => same(c.category, parent) && same(c.subcategory, sub))) ||
      categories.find((c) => same(c.category, parent) && !c.subcategory);
    const pick = find(category) || (orElse && find(orElse));
    if (pick) {
      out.category = pick.category;
      changed.push("category");
      if (pick.subcategory && !out.subcategory) {
        out.subcategory = pick.subcategory;
        changed.push("subcategory");
      }
    }
  }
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
