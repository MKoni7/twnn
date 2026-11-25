import "server-only";

// Pure text normalization for catalogue imports (docs/IMPORTS.md). No I/O here: header mapping,
// cell cleaning and the tolerant parsers (money, weight, lists, enums) shared by parse and validate.

/** Canonical import columns, in template order (docs/IMPORTS.md § Columns). */
export const COLUMNS = [
  "product_name",
  "category",
  "subcategory",
  "audience",
  "brand",
  "description",
  "quality_tier",
  "product_key",
  "cny_cost",
  "china_domestic_shipping",
  "public_selling_price",
  "comparable_retail",
  "value_tier",
  "size_options",
  "colour_options",
  "supplier",
  "platform",
  "private_source_url",
  "weight_g",
  "bulk_class",
  "verified",
  "availability",
  "image_refs",
] as const;
export type Column = (typeof COLUMNS)[number];

/** Columns the file must contain (a missing header is a file-level error). */
export const REQUIRED_COLUMNS: readonly Column[] = ["product_name", "category", "cny_cost"];

/** Fields an admin may edit in the review table: every column plus the "create this supplier" flag. */
export const EDITABLE_FIELDS = [...COLUMNS, "create_supplier", "source_title", "ai_suggested", "option_axis"] as const;
export type EditableField = (typeof EDITABLE_FIELDS)[number];
export const isEditableField = (k: string): k is EditableField => (EDITABLE_FIELDS as readonly string[]).includes(k);

/** Cleaned (not yet typed) values; the `normalized` JSON stored on import_rows. */
export type NormalizedRow = Partial<Record<EditableField, string>>;

/** Hard cap for stored cell text: one above the longest legal field (description 5000) so over-length is detected, not hidden. */
export const CELL_MAX = 5001;

const ALIASES: Record<Column, string[]> = {
  product_name: ["name", "title", "product", "productname", "product_title", "item_name", "item"],
  category: ["categories", "main_category", "category_name"],
  subcategory: ["sub_category", "subcat", "sub_cat", "subcategory_name"],
  audience: ["gender", "target", "target_audience"],
  brand: ["brand_name"],
  description: ["desc", "details", "product_description"],
  quality_tier: ["tier", "quality", "quality_level", "tier_name", "grade"],
  product_key: ["key", "group", "group_key", "sku", "product_sku", "style", "style_code", "product_id"],
  cny_cost: ["cost", "cost_cny", "cny", "price_cny", "cost_rmb", "rmb_cost", "cny_price", "unit_cost", "cost_yuan"],
  china_domestic_shipping: ["domestic_shipping", "domestic_shipping_cny", "china_shipping", "cn_shipping", "shipping_cny", "domestic_freight"],
  public_selling_price: ["selling_price", "sell_price", "price", "price_cad", "retail_price", "public_price", "sale_price"],
  comparable_retail: ["comparable", "comparable_retail_price", "msrp", "retail_comparable", "comparable_price"],
  value_tier: ["value", "pricing_tier", "markup_tier"],
  size_options: ["sizes", "size", "size_list"],
  colour_options: ["colours", "colour", "color_options", "colors", "color", "colour_list"],
  supplier: ["supplier_name", "vendor", "seller", "shop", "store"],
  platform: ["source_platform", "supplier_platform", "marketplace"],
  private_source_url: ["source_url", "url", "link", "source_link", "product_url", "supplier_url"],
  weight_g: ["weight", "weight_grams", "grams", "weight_in_g", "estimated_weight_g"],
  bulk_class: ["bulk", "bulkiness", "size_class"],
  verified: ["is_verified", "verified_quality", "is_verified_quality"],
  availability: ["stock", "in_stock", "availability_status"],
  image_refs: ["images", "image", "image_urls", "image_files", "photos", "pictures", "image_urls_or_files"],
};

/** "Product Name " / "product-name" / "PRODUCT_NAME" -> "product_name". */
export function normalizeHeader(h: string): string {
  return h
    .normalize("NFKC")
    .replace(/^﻿/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

const HEADER_LOOKUP: Map<string, Column> = (() => {
  const m = new Map<string, Column>();
  for (const c of COLUMNS) m.set(c, c);
  for (const c of COLUMNS) for (const a of ALIASES[c]) if (!m.has(normalizeHeader(a))) m.set(normalizeHeader(a), c);
  return m;
})();

export type HeaderMap = {
  /** Column index -> canonical column (first occurrence wins). */
  byIndex: Map<number, Column>;
  unknown: string[];
  duplicates: string[];
  missingRequired: Column[];
};

export function mapHeaders(headers: readonly string[]): HeaderMap {
  const byIndex = new Map<number, Column>();
  const seen = new Set<Column>();
  const unknown: string[] = [];
  const duplicates: string[] = [];
  headers.forEach((raw, i) => {
    const label = String(raw ?? "").trim();
    if (!label) return;
    const col = HEADER_LOOKUP.get(normalizeHeader(label));
    if (!col) return void unknown.push(label.slice(0, 60));
    if (seen.has(col)) return void duplicates.push(label.slice(0, 60));
    seen.add(col);
    byIndex.set(i, col);
  });
  return { byIndex, unknown, duplicates, missingRequired: REQUIRED_COLUMNS.filter((c) => !seen.has(c)) };
}

// ── Text ─────────────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&nbsp;": " " };

/** Removes HTML tags and control characters (IMPORTS: "HTML stripped"). Output is plain text. */
export function stripHtml(s: string): string {
  let out = s;
  // Repeat so nested/obfuscated tags like "<<b>script>" cannot reassemble.
  for (let i = 0; i < 5; i++) {
    const next = out.replace(/<!--[\s\S]*?-->/g, "").replace(/<\/?[a-zA-Z!?][^>]*>/g, "");
    if (next === out) break;
    out = next;
  }
  out = out.replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (m) => ENTITIES[m] ?? m);
  return out.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‍⁠﻿]/g, "");
}

/** Single-line text: tags stripped, whitespace collapsed, trimmed, capped. */
export function cleanLine(v: unknown, max = CELL_MAX): string {
  if (v === null || v === undefined) return "";
  return stripHtml(String(v).normalize("NFC")).replace(/\s+/g, " ").trim().slice(0, max);
}

/** Multi-line text (descriptions): tags stripped, lines trimmed, blank runs collapsed. */
export function cleanBlock(v: unknown, max = CELL_MAX): string {
  if (v === null || v === undefined) return "";
  return stripHtml(String(v).normalize("NFC"))
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

// ── Money / numbers ──────────────────────────────────────────────────────────

/**
 * "¥1,234.50" / "$ 12" / "CNY 130" / "12.5 CAD" -> "1234.50" / "12" / "130" / "12.5".
 * Returns the cleaned text when it is not a plain non-negative decimal so the admin sees (and fixes) what was typed.
 */
export function cleanMoney(v: unknown): string {
  const s = cleanLine(v);
  if (!s) return "";
  const stripped = s.replace(/(cny|rmb|cad|usd|yuan|元|￥|¥|\$)/gi, "").replace(/[\s ,_']/g, "");
  return /^(\d+\.?\d*|\.\d+)$/.test(stripped) ? stripped.replace(/\.$/, "").replace(/^\./, "0.") : s;
}

/** Plain non-negative decimal with at most 7 integer digits; the same ceiling as the catalogue forms. */
export const MONEY_RE = /^\d{1,7}(\.\d+)?$/;

/** "350" / "350g" / "1,200 g" / "0.4kg" -> grams text. Unparseable input is returned cleaned. */
export function cleanWeight(v: unknown): string {
  const s = cleanLine(v);
  if (!s) return "";
  const m = /^(\d[\d,]*(?:\.\d+)?)\s*(kg|g|grams?|克|公斤)?$/i.exec(s);
  if (!m) return s;
  const n = Number(m[1]!.replace(/,/g, ""));
  const unit = (m[2] ?? "g").toLowerCase();
  const grams = unit === "kg" || unit === "公斤" ? n * 1000 : n;
  return Number.isFinite(grams) ? String(Math.round(grams)) : s;
}

// ── Lists ────────────────────────────────────────────────────────────────────

function splitOn(v: unknown, separators: RegExp): string[] {
  const s = cleanLine(v);
  if (!s) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of s.split(separators)) {
    const t = part.trim();
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      out.push(t);
    }
  }
  return out;
}

/** "S|M|L" / "S, M, L" / "S;M" -> ["S","M","L"], de-duplicated case-insensitively, order kept. */
export const splitList = (v: unknown): string[] => splitOn(v, /[|,;，、]/);

/** Image refs split on `|` and `;` only: URLs may legally contain commas. */
export const splitRefs = (v: unknown): string[] => splitOn(v, /[|;]/);

export const joinList = (xs: string[]) => xs.join("|");

// ── Enums (recognized synonyms map to canonical values; unknown text is kept for the validator to flag) ──

const norm = (v: unknown) => cleanLine(v).toLowerCase().replace(/[\s-]+/g, "_");

const AUDIENCE_SYNONYMS: Record<string, string> = {
  men: "men", man: "men", mens: "men", "men's": "men", male: "men", m: "men", gents: "men",
  women: "women", woman: "women", womens: "women", "women's": "women", female: "women", f: "women", ladies: "women", lady: "women",
  unisex: "unisex", all: "unisex", both: "unisex", neutral: "unisex",
};
export const cleanAudience = (v: unknown) => (cleanLine(v) ? (AUDIENCE_SYNONYMS[norm(v)] ?? norm(v)) : "");

export const cleanValueTier = (v: unknown) => (cleanLine(v) ? norm(v) : "");
export const cleanBulkClass = (v: unknown) => (cleanLine(v) ? norm(v) : "");

const AVAILABILITY_SYNONYMS: Record<string, string> = {
  available: "available", in_stock: "available", instock: "available", yes: "available", y: "available", "1": "available", true: "available",
  check_availability: "check_availability", check: "check_availability", ask: "check_availability", on_request: "check_availability", unknown: "check_availability",
  unavailable: "unavailable", out_of_stock: "unavailable", oos: "unavailable", sold_out: "unavailable", no: "unavailable", n: "unavailable", "0": "unavailable", false: "unavailable",
};
export const cleanAvailability = (v: unknown) => (cleanLine(v) ? (AVAILABILITY_SYNONYMS[norm(v)] ?? norm(v)) : "");

const PLATFORM_SYNONYMS: Record<string, string> = {
  yupoo: "yupoo", taobao: "taobao", tb: "taobao", weidian: "weidian", wd: "weidian", "1688": "1688", ali1688: "1688", alibaba: "1688",
  direct: "direct", factory: "direct", other: "other",
};
export const cleanPlatform = (v: unknown) => (cleanLine(v) ? (PLATFORM_SYNONYMS[norm(v)] ?? norm(v)) : "");

const TRUE_WORDS = new Set(["yes", "y", "true", "1", "verified", "x", "t"]);
const FALSE_WORDS = new Set(["no", "n", "false", "0", "f", "none", "-"]);
/** -> "yes" | "no" | cleaned text (flagged by the validator). Blank stays blank. */
export function cleanBool(v: unknown): string {
  const s = cleanLine(v);
  if (!s) return "";
  const k = s.toLowerCase();
  return TRUE_WORDS.has(k) ? "yes" : FALSE_WORDS.has(k) ? "no" : s;
}

// ── Keys and slugs ───────────────────────────────────────────────────────────

/** Grouping key: lowercase, accents folded, punctuation and whitespace collapsed. */
export function normalizeKey(v: unknown): string {
  return cleanLine(v)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** URL slug (^[a-z0-9]+(-[a-z0-9]+)*$, <= 120); empty when nothing usable remains (e.g. all-CJK names). */
export function slugify(v: unknown): string {
  return cleanLine(v)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120)
    .replace(/-+$/g, "");
}

/** Tier code ^[a-z0-9_]{1,40}$ from a display name; empty when nothing usable remains. */
export function tierCodeOf(v: unknown): string {
  return cleanLine(v)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40)
    .replace(/_+$/g, "");
}

// ── Row cleaning ─────────────────────────────────────────────────────────────

/** Raw canonical cells (strings as found in the file) -> cleaned strings. Typing and rules live in validate.ts. */
export function cleanRow(cells: Partial<Record<EditableField, unknown>>): NormalizedRow {
  const get = (k: EditableField) => cells[k];
  const out: NormalizedRow = {
    product_name: cleanLine(get("product_name")),
    category: cleanLine(get("category")),
    subcategory: cleanLine(get("subcategory")),
    audience: cleanAudience(get("audience")),
    brand: cleanLine(get("brand")),
    description: cleanBlock(get("description")),
    quality_tier: cleanLine(get("quality_tier")),
    product_key: cleanLine(get("product_key")),
    cny_cost: cleanMoney(get("cny_cost")),
    china_domestic_shipping: cleanMoney(get("china_domestic_shipping")),
    public_selling_price: cleanMoney(get("public_selling_price")),
    comparable_retail: cleanMoney(get("comparable_retail")),
    value_tier: cleanValueTier(get("value_tier")),
    size_options: joinList(splitList(get("size_options"))),
    colour_options: joinList(splitList(get("colour_options"))),
    supplier: cleanLine(get("supplier")),
    platform: cleanPlatform(get("platform")),
    private_source_url: cleanLine(get("private_source_url")),
    weight_g: cleanWeight(get("weight_g")),
    bulk_class: cleanBulkClass(get("bulk_class")),
    verified: cleanBool(get("verified")),
    availability: cleanAvailability(get("availability")),
    image_refs: joinList(splitRefs(get("image_refs"))),
    create_supplier: cleanBool(get("create_supplier")),
    // Internal bookkeeping (D-D35), never published: the album title before it was renamed, and whether the
    // AI suggestion already ran ("yes") or could not ("failed"), so a re-run never overwrites the admin's edits.
    source_title: cleanLine(get("source_title")),
    ai_suggested: ["yes", "failed"].includes(cleanLine(get("ai_suggested"))) ? cleanLine(get("ai_suggested")) : "",
    // "colour": rows sharing a product_key are colourways of one product, quality_tier holds the colour name (D-D38).
    option_axis: cleanLine(get("option_axis")) === "colour" ? "colour" : "",
  };
  // Blank values are omitted so the JSON stays small and "absent" has one representation.
  for (const k of Object.keys(out) as EditableField[]) if (out[k] === "") delete out[k];
  return out;
}
