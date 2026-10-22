import "server-only";
import { resolve } from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { serverEnv } from "@/lib/env";
import { assertLocalOrAllowed, scriptSql } from "./script-utils";

export const MIGRATIONS_FOLDER = resolve(process.cwd(), "src/db/migrations");

/** Applies pending migrations with drizzle's migrator. */
export async function runMigrations(): Promise<void> {
  serverEnv();
  assertLocalOrAllowed("db:migrate");
  const client = scriptSql();
  try {
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await client.end();
  }
}
