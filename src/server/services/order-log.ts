import "server-only";
import { eq, isNull, and } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import type { Actor, OrderEventType, OrderStatus } from "@/contracts/enums";
import { schema } from "@/db/client";
import { generateOrderToken, hashToken, openOrderToken, sealOrderToken } from "@/lib/crypto";
import type { Executor } from "./pricing";

// Shared write helpers for the order vertical slice: events, audit entries and access tokens.
// Every status change calls recordOrderEvent + an audit write in the SAME transaction (ORDER_LIFECYCLE intro).

export type OrderEventInput = {
  orderId: string;
  orderItemId?: string | null;
  type: OrderEventType;
  fromStatus?: string | null;
  toStatus?: string | null;
  message?: string | null;
  customerVisible: boolean;
  actor: Actor;
  adminId?: string | null;
  data?: unknown;
};

export async function recordOrderEvent(ex: Executor, e: OrderEventInput): Promise<string> {
  const [row] = await ex
    .insert(schema.orderEvents)
    .values({
      orderId: e.orderId,
      orderItemId: e.orderItemId ?? null,
      type: e.type,
      fromStatus: e.fromStatus ?? null,
      toStatus: e.toStatus ?? null,
      message: e.message ?? null,
      customerVisible: e.customerVisible,
      actor: e.actor,
      adminId: e.adminId ?? null,
      data: e.data ?? null,
    })
    .returning({ id: schema.orderEvents.id });
  return row!.id;
}

export type AuditEntry = { action: string; entityType: string; entityId: string | null; before?: unknown; after?: unknown; ipHash?: string | null };

/** Audit entry for actions with no admin session (customer on the tracking page, cron). */
export async function writeSystemAudit(ex: Executor, entry: AuditEntry): Promise<void> {
  await ex.insert(schema.auditLogs).values({
    adminId: null,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    before: entry.before ?? null,
    after: entry.after ?? null,
    ipHash: entry.ipHash ?? null,
  });
}

/** Admin audit entry with an optional ip hash (common.writeAudit has none). */
export async function writeAdminAudit(ex: Executor, admin: AdminSession, entry: AuditEntry): Promise<void> {
  await ex.insert(schema.auditLogs).values({
    adminId: admin.adminId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    before: entry.before ?? null,
    after: entry.after ?? null,
    ipHash: entry.ipHash ?? null,
  });
}

/**
 * Issues a new tracking token for an order (D-17: one active token). Any active token is revoked first,
 * in the caller's transaction. Returns the raw token, which exists only in this return value.
 */
export async function issueOrderToken(ex: Executor, orderId: string, createdBy: "system" | "admin"): Promise<{ token: string; tokenId: string }> {
  await ex
    .update(schema.orderAccessTokens)
    .set({ revokedAt: new Date(), tokenCiphertext: null })
    .where(and(eq(schema.orderAccessTokens.orderId, orderId), isNull(schema.orderAccessTokens.revokedAt)));
  const token = generateOrderToken();
  const [row] = await ex
    .insert(schema.orderAccessTokens)
    .values({ orderId, tokenHash: hashToken(token), tokenCiphertext: sealOrderToken(token), createdBy })
    .returning({ id: schema.orderAccessTokens.id });
  return { token, tokenId: row!.id };
}

export async function revokeOrderTokens(ex: Executor, orderId: string): Promise<number> {
  const rows = await ex
    .update(schema.orderAccessTokens)
    .set({ revokedAt: new Date(), tokenCiphertext: null })
    .where(and(eq(schema.orderAccessTokens.orderId, orderId), isNull(schema.orderAccessTokens.revokedAt)))
    .returning({ id: schema.orderAccessTokens.id });
  return rows.length;
}

/**
 * The working private link path for an order's active token, decrypted from token_ciphertext (D-D17), or null
 * when there is no active token or it predates encryption / the key is unavailable. Callers: customer emails
 * (send time) and the admin order page; the result must never reach a public payload or a log.
 */
export async function currentTrackingPath(ex: Executor, orderId: string): Promise<string | null> {
  const [row] = await ex
    .select({ number: schema.orders.number, hash: schema.orderAccessTokens.tokenHash, ciphertext: schema.orderAccessTokens.tokenCiphertext })
    .from(schema.orderAccessTokens)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.orderAccessTokens.orderId))
    .where(and(eq(schema.orderAccessTokens.orderId, orderId), isNull(schema.orderAccessTokens.revokedAt)))
    .limit(1);
  if (!row) return null;
  const token = openOrderToken(row.ciphertext, row.hash);
  return token ? trackingPath(row.number, token) : null;
}

/** The active token's id and, when recoverable, its working link path. */
export async function activeTokenInfo(ex: Executor, orderId: string): Promise<{ tokenId: string; path: string | null } | null> {
  const [row] = await ex
    .select({ id: schema.orderAccessTokens.id, number: schema.orders.number, hash: schema.orderAccessTokens.tokenHash, ciphertext: schema.orderAccessTokens.tokenCiphertext })
    .from(schema.orderAccessTokens)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.orderAccessTokens.orderId))
    .where(and(eq(schema.orderAccessTokens.orderId, orderId), isNull(schema.orderAccessTokens.revokedAt)))
    .limit(1);
  if (!row) return null;
  const token = openOrderToken(row.ciphertext, row.hash);
  return { tokenId: row.id, path: token ? trackingPath(row.number, token) : null };
}

export const trackingPath = (orderNumber: number, token: string) => `/order/${orderNumber}?t=${token}`;

/** Status-change event with the standard shape. */
export function statusChangeEvent(
  orderId: string,
  from: OrderStatus | null,
  to: OrderStatus,
  message: string,
  actor: Actor,
  adminId: string | null,
  options: { customerVisible?: boolean; type?: OrderEventType; data?: unknown } = {},
): OrderEventInput {
  return { orderId, type: options.type ?? "status_change", fromStatus: from, toStatus: to, message, customerVisible: options.customerVisible ?? true, actor, adminId, data: options.data };
}

/** "$12.50" for customer-visible event messages (display only). */
export const centsLabel = (cents: number): string => `${cents < 0 ? "-" : ""}$${(Math.abs(cents) / 100).toFixed(2)}`;
