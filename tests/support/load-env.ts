import { existsSync } from "node:fs";
import { resolve } from "node:path";

// Side-effect module: import it FIRST in any test file that touches env.
// Loads .env.local when present (never overrides variables already set). Values are never logged.
const file = resolve(process.cwd(), ".env.local");
if (existsSync(file)) process.loadEnvFile(file);

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var for tests: ${name}`);
  return v;
}

/** Throws unless DATABASE_URL points at a local database. Tests reset/mutate data. */
export function assertLocalDatabase(): void {
  const url = new URL(requireEnv("DATABASE_URL"));
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname)) {
    throw new Error(`Refusing to run: DATABASE_URL host "${url.hostname}" is not local.`);
  }
}
