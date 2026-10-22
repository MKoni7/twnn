// CLI entry for `pnpm db:migrate` and importable API. This file must not statically import
// server-only code: the CLI path installs the `server-only` neutralizer first (script-bootstrap),
// which only works if the rest of the graph is loaded afterwards via dynamic import.
import { pathToFileURL } from "node:url";

export async function runMigrations(): Promise<void> {
  return (await import("./migrate-impl")).runMigrations();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    await import("./script-bootstrap");
    await runMigrations();
    console.log("Migrations applied.");
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Migration failed.");
    process.exit(1);
  }
}
