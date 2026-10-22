import postgres from "postgres";
import { assertLocalDatabase, requireEnv } from "./load-env";

/** Raw postgres.js client for assertions, independent of src/db (connects as the DATABASE_URL role). */
export function testSql() {
  assertLocalDatabase();
  return postgres(requireEnv("DATABASE_URL"), { max: 2, onnotice: () => {} });
}
export type TestSql = ReturnType<typeof testSql>;
export type Tx = Parameters<Parameters<TestSql["begin"]>[1]>[0];

class Rollback extends Error {}

/** Runs fn in a transaction that is always rolled back; returns fn's result. */
export async function inRollback<T>(sql: TestSql, fn: (tx: Tx) => Promise<T>): Promise<T> {
  let result: T | undefined;
  try {
    await sql.begin(async (tx) => {
      result = await fn(tx);
      throw new Rollback();
    });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
  return result as T;
}
