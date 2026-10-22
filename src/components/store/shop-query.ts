import { ProductListQuery } from "@/contracts/inputs";

export type RawSearchParams = Record<string, string | string[] | undefined>;

/** First value per key; empty strings (blank GET-form fields) are dropped so they never coerce to 0. */
function flatten(raw: RawSearchParams): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    const v = Array.isArray(value) ? value[0] : value;
    if (typeof v === "string" && v.trim() !== "") out[key] = v;
  }
  return out;
}

/** Validates URL params; invalid keys are discarded (defaults apply) so shared links never error. */
export function parseShopQuery(raw: RawSearchParams): ProductListQuery {
  const flat = flatten(raw);
  for (let attempt = 0; attempt < 10; attempt++) {
    const parsed = ProductListQuery.safeParse(flat);
    if (parsed.success) return parsed.data;
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (typeof key === "string") delete flat[key];
    }
  }
  return ProductListQuery.parse({});
}

/** Canonical query string for a parsed query (omits defaults), with optional overrides. */
export function shopHref(basePath: string, query: ProductListQuery, overrides: Partial<ProductListQuery> = {}, omit: (keyof ProductListQuery)[] = []): string {
  const q = { ...query, ...overrides };
  const params = new URLSearchParams();
  const set = (k: string, v: string | number | boolean | undefined) => {
    if (v !== undefined && v !== "" && !omit.includes(k as keyof ProductListQuery)) params.set(k, String(v));
  };
  set("category", q.category);
  set("audience", q.audience);
  set("minPrice", q.minPrice);
  set("maxPrice", q.maxPrice);
  set("size", q.size);
  if (q.verified) set("verified", "1");
  set("q", q.q);
  if (q.sort !== "newest") set("sort", q.sort);
  if (q.page > 1) set("page", q.page);
  const s = params.toString();
  return s ? `${basePath}?${s}` : basePath;
}
