import { assertLocalDatabase } from "../support/load-env";

// Runs once per integration run: refuse non-local databases, then drop/recreate, migrate and seed.
export default async function setup() {
  assertLocalDatabase();
  const { resetDatabase } = await import("@/db/reset");
  await resetDatabase();
}
