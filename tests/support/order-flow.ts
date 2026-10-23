import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import { db, schema } from "@/db/client";
import * as admin from "@/server/services/orders-admin";
import { submitOrderRequest } from "@/server/services/public-orders";
import type { TestSql } from "./db";

// Shared helpers for CRM integration tests: drive a real order through the service layer. The caller's file
// must mock "@/lib/email" and "next/server" like tests/integration/orders.test.ts does.

export type Line = { productId: string; tierId: string; variantId: string; quantity: number };

export const uniq = () => randomUUID().slice(0, 8);
export const testIp = () => `203.0.113.${Math.floor(Math.random() * 250) + 1}-${randomUUID().slice(0, 6)}`;
export const tokenOf = (path: string) => new URL(path, "http://x.test").searchParams.get("t")!;

export async function adminSession(): Promise<AdminSession> {
  const [row] = await db.select().from(schema.admins).where(eq(schema.admins.active, true)).limit(1);
  return { adminId: row!.id, authUserId: row!.authUserId, email: row!.email, displayName: row!.displayName };
}

export async function pickLines(slugs: [string, number][]): Promise<Line[]> {
  const out: Line[] = [];
  for (const [slug, quantity] of slugs) {
    const [p] = await db.select().from(schema.products).where(eq(schema.products.slug, slug));
    const [tier] = await db.select().from(schema.productQualityTiers).where(eq(schema.productQualityTiers.productId, p!.id)).orderBy(schema.productQualityTiers.sortOrder);
    const variants = await db.select().from(schema.productVariants).where(eq(schema.productVariants.productId, p!.id));
    const variant = variants.find((v) => v.active && v.availability === "available")!;
    out.push({ productId: p!.id, tierId: tier!.id, variantId: variant.id, quantity });
  }
  return out;
}

export async function orderRow(number: number) {
  const [o] = await db.select().from(schema.orders).where(eq(schema.orders.number, number));
  return o!;
}

export async function orderItemsOf(orderId: string) {
  return db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, orderId)).orderBy(schema.orderItems.lineNo);
}

export async function submitOrder(lines: Line[], contact: Record<string, unknown>) {
  const r = await submitOrderRequest({ lines, contact, turnstileToken: "test-token", urgent: false }, { ip: testIp() });
  if (!r.ok) throw new Error(`submit failed: ${r.error.code} ${r.error.message}`);
  return { number: r.data.orderNumber, token: tokenOf(r.data.trackingPath) };
}

/** request -> confirmed -> accepted -> fully paid. Returns the paid amount in cents. */
export async function payOrder(session: AdminSession, number: number): Promise<{ orderId: string; totalCents: number }> {
  const o = await orderRow(number);
  await admin.confirmQuote(session, { orderId: o.id, expectedRevision: o.quoteRevision, sendEmail: false });
  await admin.recordAcceptance(session, { orderId: o.id, revision: 1, note: "phone" });
  const total = (await orderRow(number)).quotedTotalCents!;
  await admin.recordPayment(session, { orderId: o.id, amount: (total / 100).toFixed(2), method: "etransfer", sendEmail: false });
  return { orderId: o.id, totalCents: total };
}

/** Fully paid, items "arrived" (simulated; warehouse tracking is M6), ready, then completed. */
export async function completeOrder(session: AdminSession, sql: TestSql, number: number) {
  const paid = await payOrder(session, number);
  await sql`update order_items set fulfillment_status = 'arrived' where order_id = ${paid.orderId} and fulfillment_status = 'queued'`;
  await admin.transitionOrder(session, { orderId: paid.orderId, action: "mark_ready", sendEmail: false, allowIncomplete: false });
  await admin.transitionOrder(session, { orderId: paid.orderId, action: "complete", sendEmail: false, allowIncomplete: true });
  return paid;
}

/** FK-ordered removal of orders (and their children), including reviews. Paid orders are un-paid first (item-freeze trigger). */
export async function deleteOrdersByNumber(sql: TestSql, numbers: number[]) {
  if (!numbers.length) return;
  const ids = (await sql`select id from orders where number = any(${numbers})`).map((r) => r.id as string);
  if (!ids.length) return;
  const files = await sql`select ri.storage_key, ri.public_key from review_images ri join reviews r on r.id = ri.review_id join order_items oi on oi.id = r.order_item_id where oi.order_id = any(${ids})`;
  await sql`delete from review_images where review_id in (select r.id from reviews r join order_items oi on oi.id = r.order_item_id where oi.order_id = any(${ids}))`;
  await sql`delete from reviews where order_item_id in (select id from order_items where order_id = any(${ids}))`;
  await sql`update orders set status = 'request_submitted', paid_at = null where id = any(${ids})`;
  await sql`delete from email_log where order_id = any(${ids})`;
  await sql`delete from order_events where order_id = any(${ids})`;
  await sql`delete from order_adjustments where order_id = any(${ids})`;
  await sql`delete from payments where order_id = any(${ids})`;
  await sql`delete from order_access_tokens where order_id = any(${ids})`;
  await sql`delete from order_items where order_id = any(${ids})`;
  await sql`delete from orders where id = any(${ids})`;
  return files as unknown as { storage_key: string; public_key: string | null }[];
}
