// CLI entry for `pnpm db:seed` and importable API (see ../migrate.ts for why imports are dynamic).
import { pathToFileURL } from "node:url";

/** Idempotent: re-running never duplicates or overwrites existing rows. */
export async function seed(): Promise<void> {
  return (await import("./run")).seed();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    await import("../script-bootstrap");
    await seed();
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Seed failed.");
    process.exit(1);
  }
}
