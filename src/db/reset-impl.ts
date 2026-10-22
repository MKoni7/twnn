import "server-only";
import { serverEnv } from "@/lib/env";
import { runMigrations } from "./migrate-impl";
import { seed } from "./seed/run";
import { assertDestructiveAllowed, scriptSql } from "./script-utils";

/** Drops and recreates schema `public` (and drizzle's bookkeeping), restoring Supabase's schema grants. */
export async function dropAndRecreatePublicSchema(): Promise<void> {
  serverEnv();
  assertDestructiveAllowed("db:reset");
  const client = scriptSql();
  try {
    await client.unsafe(`
      drop schema if exists public cascade;
      drop schema if exists drizzle cascade;
      create schema public;
      grant usage on schema public to postgres, anon, authenticated, service_role;
      grant all on schema public to postgres, service_role;
    `);
  } finally {
    await client.end();
  }
}

/** Local/test only: wipe, migrate, seed. Exported for the integration global setup. */
export async function resetDatabase(options: { seed?: boolean } = {}): Promise<void> {
  await dropAndRecreatePublicSchema();
  await runMigrations();
  if (options.seed !== false) await seed();
}
