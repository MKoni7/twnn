// Reads the yuan price a supplier writes in an album title (D-D31). Pure, so the import review can reuse it.

const YUAN = String.raw`[￥¥]\s*[~～≈]?\s*`;
const NUM = String.raw`\d{1,6}(?:\.\d{1,2})?`;
const LABEL = String.raw`[A-Za-z][A-Za-z-]{0,15}`;
/** "TOP￥~229 PANTS￥~236": a yuan price after each piece's label. */
const SET_EACH = new RegExp(String.raw`(${LABEL})\s*${YUAN}(${NUM})`, "g");
/** "￥~TOP 99 PANTS 99": one yuan sign, then label/price pairs. */
const SET_AFTER = new RegExp(String.raw`${YUAN}((?:${LABEL}\s*${NUM}\s*){2,})`);
/**
 * A price written after the number: "430Y 【LJR】…" (Y for yuan, only at the very start of the title, since "10Y"
 * elsewhere is often a child's age size) or "430元" anywhere.
 */
const SUFFIX_YUAN = String.raw`^\s*(${NUM})\s*Y(?![A-Za-z])|(?<![\d.])(${NUM})\s*元`;
const PAIR = new RegExp(String.raw`(${LABEL})\s*(${NUM})`, "g");

export type SetPart = { label: string; cny: string };

const tidy = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s\-–|:,]+|[\s\-–|:,]+$/g, "").trim();

/** Adds yuan amounts in whole fen so "99.5 + 99.5" is "199", not a float. */
function sumYuan(values: string[]): string {
  const fen = values.reduce((t, v) => t + Math.round(Number(v) * 100), 0);
  return fen % 100 === 0 ? String(fen / 100) : (fen / 100).toFixed(2);
}

/**
 * "￥168 CAR" -> { name: "CAR", cny: "168" }. Only an explicit yuan sign counts as a price. Stores often write an
 * approximate price as "￥~109" or "￥ ~ 135"; the "about" mark is dropped and the number kept as the cost.
 * A set priced per piece ("TOP￥~229 PANTS￥~236 …" or "￥~TOP 99 PANTS 99 …") costs the sum of its pieces; the
 * piece labels stay in the name ("TOP PANTS …") and the prices are returned in `parts`.
 */
export function splitTitlePrice(title: string): { name: string; cny: string | null; parts?: SetPart[] } {
  const each = [...title.matchAll(SET_EACH)];
  if (each.length >= 2) {
    const parts = each.map((m) => ({ label: m[1]!, cny: m[2]! }));
    return { name: tidy(title.replace(SET_EACH, (_all, label: string) => ` ${label} `)), cny: sumYuan(parts.map((p) => p.cny)), parts };
  }
  const after = SET_AFTER.exec(title);
  if (after) {
    const parts = [...after[1]!.matchAll(PAIR)].map((m) => ({ label: m[1]!, cny: m[2]! }));
    const labels = parts.map((p) => p.label).join(" ");
    return { name: tidy(title.replace(after[0], ` ${labels} `)), cny: sumYuan(parts.map((p) => p.cny)), parts };
  }
  const m = new RegExp(YUAN + `(${NUM})`).exec(title) ?? new RegExp(SUFFIX_YUAN).exec(title);
  return { name: tidy(m ? title.replace(m[0], " ") : title), cny: m ? (m[1] ?? m[2])! : null };
}
