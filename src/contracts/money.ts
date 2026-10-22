import { z } from "zod";

// Branded numeric types (docs/ARCHITECTURE.md §5). Integer minor units travel as JS
// numbers (DB bigint columns use Drizzle `mode: "number"`; values stay far below 2^53).
// Arbitrary-precision values (rates, exact intermediates) travel as decimal strings so
// no float ever touches money. Arithmetic lives in src/domain/money (decimal.js).

/** CAD (or USD, when the field name says so) in integer cents. May be negative only where a field is documented as signed. */
export const Cents = z.number().int().safe().brand<"Cents">();
export type Cents = z.infer<typeof Cents>;

/** CNY in integer fen. */
export const Fen = z.number().int().safe().brand<"Fen">();
export type Fen = z.infer<typeof Fen>;

/** Weight in integer grams. */
export const Grams = z.number().int().nonnegative().safe().brand<"Grams">();
export type Grams = z.infer<typeof Grams>;

const DECIMAL_TEXT = /^-?\d+(\.\d+)?$/;

/** FX rate, multiplier or fraction as decimal text, e.g. "0.245", "1.0388". Matches DB numeric(12,6)/(8,6). */
export const Rate = z.string().regex(DECIMAL_TEXT).brand<"Rate">();
export type Rate = z.infer<typeof Rate>;

/** Exact intermediate value (e.g. unrounded CAD amount) as decimal text, kept for breakdowns and audit snapshots. */
export const DecimalString = z.string().regex(DECIMAL_TEXT).brand<"DecimalString">();
export type DecimalString = z.infer<typeof DecimalString>;

export const NonNegativeCents = Cents.refine((v) => v >= 0, "must be ≥ 0");
export const NonNegativeFen = Fen.refine((v) => v >= 0, "must be ≥ 0");

/** Validating constructors for trusted internal values (throw on invalid input). */
export const cents = (n: number): Cents => Cents.parse(n);
export const fen = (n: number): Fen => Fen.parse(n);
export const grams = (n: number): Grams => Grams.parse(n);
/** Accepts DB numeric text or a settings number; numbers are converted via their shortest round-trip string. */
export const rate = (v: string | number): Rate => Rate.parse(typeof v === "number" ? numberToDecimalText(v) : v);
export const decimalString = (v: string): DecimalString => DecimalString.parse(v);

function numberToDecimalText(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`not a finite number: ${n}`);
  const s = String(n);
  if (!/e/i.test(s)) return s;
  // Expand exponent notation (e.g. 1e-7) without float arithmetic.
  return n.toFixed(20).replace(/\.?0+$/, "");
}
