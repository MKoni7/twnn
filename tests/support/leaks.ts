import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// Canary values seeded on product `heavyweight-cotton-tee` (src/db/seed/catalogue-data.ts CANARY).
export const CANARY_STRINGS = ["CANARY_SUPPLIER_7f3a", "canary.invalid", "CANARY_NOTE_7f3a", "7777.77", "777777", "8888.88", "888888"];

// Generic private-field names that must never appear in public HTML / flight data / action responses.
export const PRIVATE_KEYS = ["cost_fen", "costFen", "comparable_retail", "comparableRetail", "manual_override", "valueTier", "value_tier", "markup", "supplier"];

// Built client JS also contains third-party library code, so only app-specific private keys are checked there
// ("markup"/"supplier" are ordinary words in library code).
export const BUNDLE_PRIVATE_KEYS = ["cost_fen", "costFen", "comparable_retail", "comparableRetail", "manual_override", "valueTier", "value_tier"];

export function findLeaks(body: string, needles: string[] = [...CANARY_STRINGS, ...PRIVATE_KEYS]): string[] {
  return needles.filter((n) => body.includes(n));
}

export function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

export function readText(path: string): string {
  return readFileSync(path, "utf8");
}
