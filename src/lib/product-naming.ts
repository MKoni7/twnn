// One naming scheme for imported products (D-D35): "[Fit] [Detail] [Item type]", e.g. "Oversized Zip-Up Hoodie".
// Shared by the AI suggestion service and the review-page quick-fill, so every name is built the same way.
// Pure functions only: safe on the server and in the browser.

export const FITS = ["Oversized", "Cropped", "Relaxed", "Boxy", "Slim", "Baggy", "Wide-Leg", "Straight-Leg"] as const;

export const DETAILS = [
  "Zip-Up",
  "Half-Zip",
  "Pullover",
  "Graphic",
  "Washed",
  "Distressed",
  "Heavyweight",
  "Fleece",
  "Knit",
  "Quilted",
  "Denim",
  "Leather",
  "Cargo",
  "Striped",
  "Waterproof",
  "Low-Top",
  "Mid-Top",
  "High-Top",
] as const;

export const ITEM_TYPES = [
  "T-Shirt",
  "Long Sleeve T-Shirt",
  "Polo Shirt",
  "Shirt",
  "Tank Top",
  "Jersey",
  "Hoodie",
  "Sweatshirt",
  "Sweater",
  "Cardigan",
  "Jacket",
  "Puffer Jacket",
  "Coat",
  "Vest",
  "Tracksuit Set",
  "Jeans",
  "Pants",
  "Sweatpants",
  "Shorts",
  "Skirt",
  "Dress",
  "Sneakers",
  "Boots",
  "Slides",
  "Cap",
  "Beanie",
  "Hat",
  "Belt",
  "Bag",
  "Backpack",
  "Tote Bag",
  "Wallet",
  "Scarf",
  "Socks",
] as const;

export type Fit = (typeof FITS)[number];
export type Detail = (typeof DETAILS)[number];
export type ItemType = (typeof ITEM_TYPES)[number];

/** "Oversized" + "Zip-Up" + "Hoodie" -> "Oversized Zip-Up Hoodie". Blank parts are left out; returns "" without a type. */
export function composeName(parts: { fit?: string; detail?: string; type?: string }): string {
  if (!parts.type?.trim()) return "";
  return [parts.fit, parts.detail, parts.type]
    .map((p) => p?.trim() ?? "")
    .filter(Boolean)
    .join(" ");
}

/**
 * Typical shipped weight in grams per item type (garment plus polybag; shoes include the box), and the store
 * category it usually belongs to as [parent, subcategory] (`orElse` when the store lacks it). Used only to fill empty fields (D-D36); the admin can
 * change both on the row, and the actual weight is measured at the warehouse.
 */
export const ITEM_DEFAULTS: Record<ItemType, { weightG: number; category: readonly [string, string?]; orElse?: readonly [string, string?] }> = {
  "T-Shirt": { weightG: 250, category: ["Tops", "T-shirts"] },
  "Long Sleeve T-Shirt": { weightG: 300, category: ["Tops", "T-shirts"] },
  "Polo Shirt": { weightG: 280, category: ["Tops"] },
  Shirt: { weightG: 300, category: ["Tops"] },
  "Tank Top": { weightG: 180, category: ["Tops"] },
  Jersey: { weightG: 300, category: ["Tops"] },
  Hoodie: { weightG: 700, category: ["Tops", "Hoodies"] },
  Sweatshirt: { weightG: 550, category: ["Tops"] },
  Sweater: { weightG: 600, category: ["Tops"] },
  Cardigan: { weightG: 550, category: ["Tops"] },
  Jacket: { weightG: 900, category: ["Tops"] },
  "Puffer Jacket": { weightG: 1200, category: ["Tops"] },
  Coat: { weightG: 1400, category: ["Tops"] },
  Vest: { weightG: 500, category: ["Tops"] },
  "Tracksuit Set": { weightG: 1200, category: ["Sets"], orElse: ["Tops"] },
  Jeans: { weightG: 750, category: ["Bottoms", "Pants"] },
  Pants: { weightG: 600, category: ["Bottoms", "Pants"] },
  Sweatpants: { weightG: 600, category: ["Bottoms", "Sweatpants"] },
  Shorts: { weightG: 350, category: ["Bottoms"] },
  Skirt: { weightG: 350, category: ["Bottoms"] },
  Dress: { weightG: 450, category: ["Tops"] },
  Sneakers: { weightG: 1300, category: ["Shoes", "Sneakers"] },
  Boots: { weightG: 1700, category: ["Shoes"] },
  Slides: { weightG: 600, category: ["Shoes"] },
  Cap: { weightG: 150, category: ["Accessories", "Hats"] },
  Beanie: { weightG: 120, category: ["Accessories", "Hats"] },
  Hat: { weightG: 180, category: ["Accessories", "Hats"] },
  Belt: { weightG: 300, category: ["Accessories", "Belts"] },
  Bag: { weightG: 800, category: ["Bags"] },
  Backpack: { weightG: 1000, category: ["Bags", "Backpacks"] },
  "Tote Bag": { weightG: 450, category: ["Bags", "Tote bags"] },
  Wallet: { weightG: 200, category: ["Accessories"] },
  Scarf: { weightG: 250, category: ["Accessories"] },
  Socks: { weightG: 100, category: ["Accessories"] },
};

/** The item type a scheme name ends with ("Oversized Zip-Up Hoodie" -> "Hoodie"), longest match first. */
export function itemTypeOfName(name: string | undefined): ItemType | null {
  const n = (name ?? "").trim().toLowerCase();
  if (!n) return null;
  let best: ItemType | null = null;
  for (const t of ITEM_TYPES) {
    const l = t.toLowerCase();
    if ((n === l || n.endsWith(` ${l}`)) && (!best || t.length > best.length)) best = t;
  }
  return best;
}

// ── Sizes ────────────────────────────────────────────────────────────────────

export const SIZE_PRESETS: { id: string; label: string; sizes: string[] }[] = [
  { id: "s-xl", label: "S, M, L, XL", sizes: ["S", "M", "L", "XL"] },
  { id: "s-xxl", label: "S to XXL", sizes: ["S", "M", "L", "XL", "XXL"] },
  { id: "xs-xl", label: "XS to XL", sizes: ["XS", "S", "M", "L", "XL"] },
  { id: "m-xxl", label: "M to XXL", sizes: ["M", "L", "XL", "XXL"] },
  { id: "m-3xl", label: "M to 3XL", sizes: ["M", "L", "XL", "XXL", "3XL"] },
  { id: "one", label: "One size", sizes: ["One Size"] },
  { id: "waist", label: "Waist 28 to 36", sizes: ["28", "30", "32", "34", "36"] },
  { id: "shoe-36-45", label: "Shoes EU 36 to 45", sizes: ["36", "37", "38", "39", "40", "41", "42", "43", "44", "45"] },
  { id: "shoe-39-45", label: "Shoes EU 39 to 45", sizes: ["39", "40", "41", "42", "43", "44", "45"] },
];

const LETTER_ORDER = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "3XL", "4XL", "5XL", "6XL"];
const LETTER_ALIASES: Record<string, string> = {
  "2XS": "XXS",
  "2XL": "XXL",
  XXXL: "3XL",
  XXXXL: "4XL",
  XXXXXL: "5XL",
  SMALL: "S",
  MEDIUM: "M",
  LARGE: "L",
  "X-LARGE": "XL",
  "XX-LARGE": "XXL",
  "ONE SIZE": "One Size",
  ONESIZE: "One Size",
  "FREE SIZE": "One Size",
  OS: "One Size",
  均码: "One Size",
};

/** One size label in canonical form ("2xl" -> "XXL", "free size" -> "One Size", "42.5" stays), or "" when it is not a size. */
export function canonicalSize(raw: string): string {
  const s = raw.trim().replace(/\s+/g, " ");
  if (!s) return "";
  const up = s.toUpperCase();
  if (LETTER_ALIASES[up]) return LETTER_ALIASES[up];
  if (LETTER_ALIASES[s]) return LETTER_ALIASES[s];
  if (LETTER_ORDER.includes(up)) return up;
  if (/^\d{1,3}(\.5)?$/.test(s)) return s;
  return "";
}

/** Canonical, de-duplicated, ordered sizes (letters by garment order, then numbers ascending). Unknown labels are dropped. */
export function normalizeSizes(list: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const raw of list) {
    const c = canonicalSize(raw);
    if (c) seen.add(c);
  }
  const rank = (s: string) => {
    if (s === "One Size") return [0, 0];
    const i = LETTER_ORDER.indexOf(s);
    return i >= 0 ? [1, i] : [2, Number(s)];
  };
  return [...seen].sort((a, b) => {
    const [ga, va] = rank(a);
    const [gb, vb] = rank(b);
    return ga !== gb ? ga! - gb! : va! - vb!;
  });
}

// ── Shoes ────────────────────────────────────────────────────────────────────

export const SHOE_TYPES: readonly ItemType[] = ["Sneakers", "Boots", "Slides"];

/** True for a shoe sizing in EU: whole or half numbers from 30 to 50 ("36", "42.5"). */
const isEuShoeSize = (s: string) => /^\d{2}(\.5)?$/.test(s) && Number(s) >= 30 && Number(s) <= 50;

/**
 * Shoe sizes kept on one scheme, EU. Size charts list US, UK, cm and EU side by side and a reader picks up a mix
 * ("9.5, 10.5, 28.5, 44.5"); only the EU column is kept.
 */
export function euShoeSizes(list: readonly string[]): string[] {
  return normalizeSizes(list).filter(isEuShoeSize);
}

/** "J1 36-48.5 DM7866" -> whole EU sizes 36 to 48. Null when the title has no EU range. */
export function euRangeFromTitle(title: string | undefined): string[] | null {
  const m = /(?<![\d.])(\d{2})(?:\.5)?\s*[-~～至到]\s*(\d{2})(?:\.5)?(?![\d.])/.exec(title ?? "");
  if (!m) return null;
  const lo = Number(m[1]);
  const hi = Number(m[2]);
  if (lo < 30 || hi > 50 || hi <= lo) return null;
  return Array.from({ length: hi - lo + 1 }, (_, i) => String(lo + i));
}

// ── Row helpers ──────────────────────────────────────────────────────────────

/**
 * A product key that keeps rows with the same clean name apart: rows with the same name would otherwise be grouped
 * into one product. Uses the Yupoo album id's last 5 digits when the source URL has one, else the row number.
 * "Oversized Hoodie", ".../albums/259549219" -> "oversized-hoodie-49219".
 */
export function uniqueProductKey(name: string, sourceUrl: string | undefined, rowNumber: number): string {
  const album = /\/albums\/(\d{1,15})/.exec(sourceUrl ?? "")?.[1];
  const suffix = album ? album.slice(-5) : `r${rowNumber}`;
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${base || "item"}-${suffix}`;
}

/** "3-6, 9" -> [3, 4, 5, 6, 9]. Returns null for anything that is not a list of numbers and ranges (max 500 rows). */
export function parseRowList(text: string): number[] | null {
  const out = new Set<number>();
  const parts = text.split(/[,\s]+/).filter(Boolean);
  if (parts.length === 0) return null;
  for (const p of parts) {
    const m = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(p);
    if (!m) return null;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (a < 1 || b < a || b - a > 500) return null;
    for (let n = a; n <= b; n++) out.add(n);
    if (out.size > 500) return null;
  }
  return [...out].sort((x, y) => x - y);
}
