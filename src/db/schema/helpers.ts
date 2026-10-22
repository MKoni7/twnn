import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { bigint, check, customType, timestamp, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";

/** Primary key: uuid with gen_random_uuid(). */
export const pk = () => uuid("id").primaryKey().defaultRandom();

export const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
/** Maintained by the set_updated_at() trigger (custom migration). */
export const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
export const tstz = (name: string) => timestamp(name, { withTimezone: true });

/** Money columns are integer minor units; `mode: "number"` is safe far beyond any real amount. */
export const money = (name: string) => bigint(name, { mode: "number" });

export const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

export const tsvector = customType<{ data: string; driverData: string }>({
  dataType: () => "tsvector",
});

const quote = (v: string) => `'${v.replace(/'/g, "''")}'`;

/** `col IN ('a','b',…)` built from the single-source enum value lists in src/contracts/enums.ts. */
export const inList = (col: AnyPgColumn, values: readonly string[]): SQL =>
  sql`${col} in (${sql.raw(values.map(quote).join(", "))})`;

/** CHECK for a text enum column (NULL passes, as for any CHECK). */
export const enumCheck = (name: string, col: AnyPgColumn, values: readonly string[]) => check(name, inList(col, values));

/** CHECK (col >= 0) for money/weight columns. */
export const nonNegative = (name: string, col: AnyPgColumn) => check(name, sql`${col} >= 0`);
