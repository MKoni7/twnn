import { cleanLine, type NormalizedRow, slugify, splitRefs, tierCodeOf } from "./normalize";

// Colourway products (D-D38): several supplier albums of the same item become ONE product whose tiers are the
// colourways. Each row keeps its own cost, source link and photos (its tier); the product name, key, category,
// brand and audience are shared. Pure, so the rules are unit-tested without a database.

export type GroupRow = { id: string; rowNumber: number; normalized: NormalizedRow };

/** Product codes in album titles ("DM7866-061", "555088-105", "AQ0818-148"): the starting colour name until the AI names it. */
const STYLE_CODE = /\b([A-Z]{0,3}\d{3,6}-\d{3})\b/;

export const styleCodeOf = (title: string | undefined): string | null => STYLE_CODE.exec(title ?? "")?.[1] ?? null;

/** The shared key for a group: from the name, with a short tail from the first album so two groups never collide. */
export function groupKeyFor(name: string, first: NormalizedRow | undefined, rowNumber: number): string {
  const album = /\/albums\/(\d{1,15})/.exec(first?.private_source_url ?? "")?.[1];
  // "c" + digits does not match GENERATED_KEY, so later AI runs keep this key.
  return `${slugify(name) || "item"}-c${album ? album.slice(-5) : rowNumber}`;
}

/** Turns rows into colourways of one product called `name`. Rows already final must be filtered out by the caller. */
export function groupAsColourways(rows: GroupRow[], name: string): Map<string, NormalizedRow> {
  const sorted = [...rows].sort((a, b) => a.rowNumber - b.rowNumber);
  const key = groupKeyFor(name, sorted[0]?.normalized, sorted[0]?.rowNumber ?? 1);
  const out = new Map<string, NormalizedRow>();
  sorted.forEach((r, i) => {
    const n = r.normalized;
    const title = n.source_title || n.product_name || "";
    const { colour_options: _drop, ai_suggested: _redo, ...rest } = n;
    out.set(r.id, {
      ...rest,
      source_title: title || undefined,
      product_name: cleanLine(name, 200),
      product_key: key,
      option_axis: "colour",
      // A colour name typed earlier stays; otherwise the style code, else a number (the AI replaces both).
      quality_tier: n.option_axis === "colour" && n.quality_tier ? n.quality_tier : (styleCodeOf(title) ?? `Colour ${i + 1}`),
    });
  });
  const settled = settleColourGroups(sorted.map((r) => ({ ...r, normalized: out.get(r.id)! })));
  for (const [id, n] of settled) out.set(id, n);
  return out;
}

const PRODUCT_FIELDS = ["category", "subcategory", "brand", "audience", "description"] as const;

/**
 * Makes every colourway group consistent: shared product fields take the most common value in the group (first row
 * wins a tie), and repeated colour names get the style code (or a number) added. Returns only rows that changed.
 */
export function settleColourGroups(rows: GroupRow[]): Map<string, NormalizedRow> {
  const groups = new Map<string, GroupRow[]>();
  for (const r of [...rows].sort((a, b) => a.rowNumber - b.rowNumber)) {
    if (r.normalized.option_axis !== "colour" || !r.normalized.product_key) continue;
    const list = groups.get(r.normalized.product_key) ?? [];
    list.push(r);
    groups.set(r.normalized.product_key, list);
  }
  const changed = new Map<string, NormalizedRow>();
  for (const list of groups.values()) {
    const next = list.map((r) => ({ ...r.normalized }));
    for (const f of PRODUCT_FIELDS) {
      const counts = new Map<string, number>();
      for (const n of next) if (n[f]) counts.set(n[f]!, (counts.get(n[f]!) ?? 0) + 1);
      if (counts.size === 0) continue;
      const best = [...counts.entries()].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
      // A subcategory only makes sense with its category: follow the row that supplied the chosen category.
      if (f === "subcategory") {
        const lead = list.map((r) => r.normalized).find((n) => n.category === next[0]!.category && n.subcategory);
        for (const n of next) n.subcategory = lead?.subcategory;
        continue;
      }
      for (const n of next) n[f] = best;
    }
    // Weight: rows without one borrow the group's first weight (same item, same box).
    const weight = next.find((n) => n.weight_g)?.weight_g;
    if (weight) for (const n of next) n.weight_g ||= weight;

    const used = new Map<string, number>();
    next.forEach((n, i) => {
      const base = n.quality_tier || `Colour ${i + 1}`;
      const code = tierCodeOf(base);
      const seen = used.get(code) ?? 0;
      used.set(code, seen + 1);
      if (seen === 0) {
        n.quality_tier = base;
        return;
      }
      const style = styleCodeOf(n.source_title);
      let candidate = style && !base.includes(style) ? `${base} (${style})` : `${base} ${seen + 1}`;
      for (let k = 2; used.has(tierCodeOf(candidate)); k++) candidate = `${base} ${k}`;
      used.set(tierCodeOf(candidate), 1);
      n.quality_tier = candidate.slice(0, 80);
    });
    list.forEach((r, i) => {
      const n = next[i]!;
      for (const k of Object.keys(n) as (keyof NormalizedRow)[]) if (n[k] === undefined || n[k] === "") delete n[k];
      if (JSON.stringify(n) !== JSON.stringify(r.normalized)) changed.set(r.id, n);
    });
  }
  return changed;
}

/** Moves the photo the AI chose (1-based among `asked`) to the front of image_refs, so it is the cover. */
export function withCover(n: NormalizedRow, asked: string[], cover: number): NormalizedRow {
  const pick = asked[cover - 1];
  if (!pick) return n;
  const refs = splitRefs(n.image_refs);
  const at = refs.findIndex((r) => r.toLowerCase() === pick);
  if (at <= 0) return n;
  return { ...n, image_refs: [refs[at]!, ...refs.slice(0, at), ...refs.slice(at + 1)].join("|") };
}
