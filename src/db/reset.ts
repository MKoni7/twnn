// CLI entry for `pnpm db:reset` and importable API (see migrate.ts for why imports are dynamic).
import { pathToFileURL } from "node:url";

/** Local/test only: drop public schema, migrate, seed. Refuses non-local DATABASE_URL or APP_ENV. */
export async function resetDatabase(options: { seed?: boolean } = {}): Promise<void> {
  return (await import("./reset-impl")).resetDatabase(options);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    await import("./script-bootstrap");
    await resetDatabase();
    console.log("Database reset, migrated and seeded.");
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Reset failed.");
    process.exit(1);
  }
}
