import "server-only";
import { bigserial, boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { createdAt, pk, updatedAt } from "./helpers";

export const admins = pgTable("admins", {
  id: pk(),
  authUserId: uuid("auth_user_id").notNull().unique(),
  email: text("email").notNull(),
  displayName: text("display_name"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}).enableRLS();

/** Insert-only (trigger). The current version is the row with the highest id. */
export const settingsVersions = pgTable("settings_versions", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  data: jsonb("data").notNull(),
  note: text("note"),
  createdBy: uuid("created_by").references(() => admins.id),
  createdAt: createdAt(),
}).enableRLS();

/** Insert-only (trigger). */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: pk(),
    adminId: uuid("admin_id").references(() => admins.id),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    ipHash: text("ip_hash"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_logs_entity_idx").on(t.entityType, t.entityId), index("audit_logs_created_idx").on(t.createdAt)],
).enableRLS();

export const rateLimitHits = pgTable(
  "rate_limit_hits",
  {
    bucket: text("bucket").notNull(),
    keyHash: text("key_hash").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.bucket, t.keyHash, t.windowStart] }), index("rate_limit_hits_window_idx").on(t.windowStart)],
).enableRLS();

