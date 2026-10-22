import "server-only";
import postgres from "postgres";
import { appEnv, serverEnv } from "@/lib/env";

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function databaseHost(url = serverEnv().DATABASE_URL): string {
  return new URL(url).hostname;
}

export function isLocalDatabase(url = serverEnv().DATABASE_URL): boolean {
  return LOCAL_HOSTS.has(databaseHost(url));
}

/** Seed/migrate refuse non-local databases unless `--allow-remote` is passed explicitly. */
export function assertLocalOrAllowed(action: string, argv = process.argv): void {
  if (!isLocalDatabase() && !argv.includes("--allow-remote")) {
    throw new Error(`${action}: DATABASE_URL host is not local; refusing (pass --allow-remote only with owner authorization).`);
  }
}

/** Hard guard for destructive operations: local host AND APP_ENV local/test. No override. */
export function assertDestructiveAllowed(action: string): void {
  const env = appEnv();
  if (!isLocalDatabase() || (env !== "local" && env !== "test")) {
    throw new Error(`${action}: refused. Requires a local database host (127.0.0.1/localhost) and APP_ENV local or test.`);
  }
}

/** Short-lived single-connection client for CLI scripts. */
export function scriptSql() {
  return postgres(serverEnv().DATABASE_URL, { max: 1, onnotice: () => {} });
}
