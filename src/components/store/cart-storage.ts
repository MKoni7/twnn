// Request cart in localStorage: { productId, tierId, variantId, quantity } ONLY (never prices).
// Pure parse/merge helpers live here so they are unit-testable without a DOM.

export type StoredCartLine = { productId: string; tierId: string; variantId: string; quantity: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isLine(v: unknown): v is StoredCartLine {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.productId === "string" &&
    UUID.test(o.productId) &&
    typeof o.tierId === "string" &&
    UUID.test(o.tierId) &&
    typeof o.variantId === "string" &&
    UUID.test(o.variantId) &&
    typeof o.quantity === "number" &&
    Number.isInteger(o.quantity) &&
    o.quantity >= 1
  );
}

/** Tolerant parse: malformed storage yields an empty/partial cart, never an exception. Extra keys are dropped. */
export function parseCart(raw: string | null): StoredCartLine[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return data.filter(isLine).map(({ productId, tierId, variantId, quantity }) => ({ productId, tierId, variantId, quantity }));
  } catch {
    return [];
  }
}

export type CartLimits = { quantityMax: number; cartLinesMax: number };

export type AddResult = { lines: StoredCartLine[]; status: "added" | "updated" | "full" };

/** Adds a line, merging with an identical product/tier/variant and clamping quantity. */
export function addLine(lines: StoredCartLine[], line: StoredCartLine, limits: CartLimits): AddResult {
  const idx = lines.findIndex((l) => l.productId === line.productId && l.tierId === line.tierId && l.variantId === line.variantId);
  if (idx >= 0) {
    const next = lines.slice();
    next[idx] = { ...next[idx], quantity: Math.min(limits.quantityMax, next[idx].quantity + line.quantity) };
    return { lines: next, status: "updated" };
  }
  if (lines.length >= limits.cartLinesMax) return { lines, status: "full" };
  return { lines: [...lines, { ...line, quantity: Math.min(limits.quantityMax, line.quantity) }], status: "added" };
}

export function cartItemCount(lines: StoredCartLine[]): number {
  return lines.reduce((n, l) => n + l.quantity, 0);
}

export function parseWishlist(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return [...new Set(data.filter((v): v is string => typeof v === "string" && UUID.test(v)))].slice(0, 100);
  } catch {
    return [];
  }
}
