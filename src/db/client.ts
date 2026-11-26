import "server-only";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";
import { serverEnv } from "@/lib/env";
import { createIdleHold, createStaleGuard } from "./hold-until-idle";
import { watchQueries } from "./query-watchdog";
import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;

// Lazy singletons: importing this module never connects (or reads env) at build time.
const g = globalThis as unknown as { __pgSql?: Sql; __drizzleDb?: Database };

const IDLE_TIMEOUT_S = 10;
// Every database use keeps the Vercel instance up until idle connections have been closed (see hold-until-idle.ts).
const hold = createIdleHold((IDLE_TIMEOUT_S + 2) * 1000);
// And a pool unused for longer than the idle timeout is replaced, not reused (see createStaleGuard).
const used = createStaleGuard(IDLE_TIMEOUT_S * 1000);

/** Stops using `pool` (if it is still current); the next database use opens a new one. */
function retire(pool: Sql, closeAfterS: number) {
  if (g.__pgSql !== pool) return;
  g.__pgSql = undefined;
  g.__drizzleDb = undefined;
  void pool.end({ timeout: closeAfterS }).catch(() => {});
}

// No single query of ours takes this long; one that does is waiting on a dead connection (see query-watchdog.ts).
const QUERY_LIMIT_MS = 25_000;

function touch() {
  // Gentle close: a query still running on the old pool may finish (it is not reused for anything new).
  if (used() && g.__pgSql) retire(g.__pgSql, 30);
  hold();
}

function getSql(): Sql {
  return (g.__pgSql ??= postgres(serverEnv().DATABASE_URL, {
    max: 5,
    prepare: false, // compatible with Supabase's transaction-mode pooler
    // The network between Vercel and the pooler may drop an idle connection without telling either side, and a
    // query written to it then waits until the function is killed (300 s). Close idle connections early (the
    // instance is held up until they are, so suspension cannot freeze this timer) and recycle old ones; fail a
    // stuck connect fast.
    idle_timeout: IDLE_TIMEOUT_S,
    max_lifetime: 60 * 5,
    connect_timeout: 10,
    onnotice: () => {},
  }));
}

function getDb(): Database {
  if (g.__drizzleDb) return g.__drizzleDb;
  const pool = getSql();
  // A stuck query closes its pool at once (destroying the dead socket fails the query) so a retry gets fresh ones.
  return (g.__drizzleDb = drizzle(watchQueries(pool, QUERY_LIMIT_MS, () => retire(pool, 0)), { schema }));
}

function lazy<T extends object>(target: () => T, callable: boolean): T {
  const base = (callable ? function () {} : {}) as unknown as T;
  return new Proxy(base, {
    apply: (_t, _this, args) => {
      touch();
      return Reflect.apply(target() as unknown as (...a: unknown[]) => unknown, undefined, args);
    },
    get: (_t, prop) => {
      touch();
      const real = target();
      const value = Reflect.get(real, prop, real);
      if (typeof value !== "function") return value;
      const bound = value.bind(real);
      // A transaction can run long after the call that started it; restart the hold when it ends (and count it
      // as use, without replacing the pool its own end just used).
      if (prop !== "transaction" && prop !== "begin") return bound;
      return (...a: unknown[]) =>
        Promise.resolve(bound(...a)).finally(() => {
          used();
          hold();
        });
    },
    has: (_t, prop) => Reflect.has(target(), prop),
  });
}

/** Drizzle over postgres.js with the full schema attached. */
export const db: Database = lazy(getDb, false);
/** The underlying postgres.js client (tagged-template SQL). */
export const sql: Sql = lazy(getSql, true);

export { schema };
