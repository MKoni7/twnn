import "../support/load-env";
import { testSql } from "../support/db";

// E2E runs log in many times; clear the local login rate-limit window so repeated runs
// don't trip "Too many attempts". Local database only (testSql asserts the host).
export default async function globalSetup() {
  const sql = testSql();
  try {
    await sql`delete from rate_limit_hits`;
  } finally {
    await sql.end();
  }
}
