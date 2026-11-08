// CLI entry for `pnpm db:bootstrap`: prepares an empty deployed database (after `pnpm db:migrate`).
// Inserts the default settings version (handoff defaults) and the first admin, nothing else:
// no demo catalogue, suppliers or canary rows (those belong to `pnpm db:seed`, local only).
// Idempotent. Needs --allow-remote for a non-local DATABASE_URL, plus SUPABASE_URL,
// SUPABASE_SERVICE_ROLE_KEY, SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD in the environment.
// See ./migrate.ts for why imports are dynamic.
import { pathToFileURL } from "node:url";

export async function bootstrapProduction(): Promise<string> {
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const { sql } = await import("drizzle-orm");
  const s = await import("./schema");
  const { serverEnv } = await import("@/lib/env");
  const { assertLocalOrAllowed, scriptSql } = await import("./script-utils");
  const { seedSettings, seedAdmin } = await import("./seed/run");

  serverEnv();
  assertLocalOrAllowed("db:bootstrap");
  const client = scriptSql();
  try {
    const db = drizzle(client, { schema: s });
    let adminStatus = "";
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(7771001)`);
      await seedSettings(tx);
      adminStatus = await seedAdmin(tx, "Owner");
    });
    return adminStatus;
  } finally {
    await client.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    await import("./script-bootstrap");
    const admin = await bootstrapProduction();
    console.log(`Bootstrap complete. Settings: ok. Admin: ${admin}.`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Bootstrap failed.");
    process.exit(1);
  }
}
