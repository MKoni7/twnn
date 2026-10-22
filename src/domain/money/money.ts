import Decimal from "decimal.js";
import { EngineError } from "@/contracts/engine";
import { cents, type Cents, type DecimalString } from "@/contracts/money";

// Money helpers shared by every engine module. All arithmetic uses a local Decimal clone
// (40 significant digits, ROUND_HALF_UP). Floats never touch money: JS numbers only carry
// integer minor units and are converted to Decimal before any arithmetic.

export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;

const DECIMAL_TEXT = /^-?\d+(\.\d+)?$/;

export function invalid(message: string): never {
  throw new EngineError("INVALID_INPUT", message);
}

/** Decimal factory. Numbers go through their shortest round-trip string; strings must be plain decimal text. */
export function dec(value: string | number | Dec): Dec {
  if (typeof value === "string") {
    if (!DECIMAL_TEXT.test(value)) return invalid(`not a decimal string: ${value}`);
    return new D(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return invalid(`not a finite number: ${value}`);
    return new D(String(value));
  }
  return value;
}

export function assertInt(value: number, name: string): void {
  if (!Number.isSafeInteger(value)) invalid(`${name} must be a safe integer, got ${value}`);
}

export function assertNonNegInt(value: number, name: string): void {
  assertInt(value, name);
  if (value < 0) invalid(`${name} must be >= 0, got ${value}`);
}

export function assertPositiveInt(value: number, name: string): void {
  assertInt(value, name);
  if (value < 1) invalid(`${name} must be >= 1, got ${value}`);
}

export function assertPositive(value: Dec, name: string): void {
  if (!value.gt(0)) invalid(`${name} must be > 0, got ${value.toFixed()}`);
}

export function assertNonNegative(value: Dec, name: string): void {
  if (value.lt(0)) invalid(`${name} must be >= 0, got ${value.toFixed()}`);
}

/** Exact decimal text (never exponent notation, never "-0"). */
export function str(value: Dec): DecimalString {
  return (value.isZero() ? "0" : value.toFixed()) as DecimalString;
}

/** Half-up (ties away from zero) to an integer. */
export function roundHalfUp(value: Dec): Dec {
  return value.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
}

/** Integer cents -> dollars. */
export function centsToDollars(value: number): Dec {
  return new D(value).div(100);
}

/** Integer fen -> yuan. */
export function fenToYuan(value: number): Dec {
  return new D(value).div(100);
}

/** Dollars (or yuan) -> integer minor units, half-up. */
export function toMinorHalfUp(amount: Dec): number {
  return roundHalfUp(amount.times(100)).toNumber() + 0; // + 0 normalises -0
}

/** Dollars -> integer cents, half-up (PRICING_ENGINE §9). */
export function toCentsHalfUp(dollars: Dec): Cents {
  return cents(toMinorHalfUp(dollars));
}

/** Dollars -> whole dollars half-up (D-25), returned as cents. */
export function toWholeDollarCentsHalfUp(dollars: Dec): Cents {
  return cents(roundHalfUp(dollars).times(100).toNumber() + 0);
}

/** Smallest multiple of `step` that is >= value. Exact values are unchanged. */
export function ceilToStep(value: Dec, step: Dec): Dec {
  return value.div(step).ceil().times(step);
}

/**
 * Largest-remainder allocation of an integer `total` over non-negative integer `weights`.
 * Quotas are computed exactly with integer division; leftover units go to the largest
 * remainders, ties to the earlier index (D-P12). Result sums exactly to `total`.
 * Throws EMPTY_ALLOCATION when there is nothing to allocate over (no weights or all zero).
 */
export function largestRemainder(total: number, weights: readonly Dec[]): number[] {
  assertNonNegInt(total, "total");
  const sum = weights.reduce((acc, w) => acc.plus(w), new D(0));
  if (!sum.gt(0)) throw new EngineError("EMPTY_ALLOCATION", "cannot allocate over zero total weight");
  const totalDec = new D(total);
  const parts = weights.map((w, index) => {
    if (w.lt(0) || !w.isInteger()) invalid(`weight must be a non-negative integer, got ${w.toFixed()}`);
    const numerator = totalDec.times(w);
    return { index, base: numerator.divToInt(sum), remainder: numerator.mod(sum) };
  });
  const result = parts.map((p) => p.base.toNumber());
  const assigned = parts.reduce((acc, p) => acc + p.base.toNumber(), 0);
  const leftover = total - assigned;
  const order = [...parts].sort((a, b) => b.remainder.cmp(a.remainder) || a.index - b.index);
  for (let i = 0; i < leftover; i++) result[order[i]!.index]! += 1;
  return result;
}
