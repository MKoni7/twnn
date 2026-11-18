import "server-only";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";
import { serverEnv } from "@/lib/env";
import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;

// Lazy singletons: importing this module never connects (or reads env) at build time.
const g = globalThis as unknown as { __pgSql?: Sql; __drizzleDb?: Database };

function getSql(): Sql {
  return (g.__pgSql ??= postgres(serverEnv().DATABASE_URL, {
    max: 5,
    prepare: false, // compatible with Supabase's transaction-mode pooler
    // A warm serverless instance can sit idle for many minutes; the network between Vercel and the pooler may
    // drop an idle connection without telling either side, and a query written to it then waits until the
    // function is killed (300 s). Close idle connections early and recycle old ones; fail a stuck connect fast.
    idle_timeout: 20,
    max_lifetime: 60 * 5,
    connect_timeout: 10,
    onnotice: () => {},
  }));
}

function getDb(): Database {
  return (g.__drizzleDb ??= drizzle(getSql(), { schema }));
}

function lazy<T extends object>(target: () => T, callable: boolean): T {
  const base = (callable ? function () {} : {}) as unknown as T;
  return new Proxy(base, {
    apply: (_t, _this, args) => Reflect.apply(target() as unknown as (...a: unknown[]) => unknown, undefined, args),
    get: (_t, prop) => {
      const real = target();
      const value = Reflect.get(real, prop, real);
      return typeof value === "function" ? value.bind(real) : value;
    },
    has: (_t, prop) => Reflect.has(target(), prop),
  });
}

/** Drizzle over postgres.js with the full schema attached. */
export const db: Database = lazy(getDb, false);
/** The underlying postgres.js client (tagged-template SQL). */
export const sql: Sql = lazy(getSql, true);

export { schema };
