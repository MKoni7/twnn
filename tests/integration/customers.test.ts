import "../support/load-env";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminSession } from "@/contracts/admin";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { InputError } from "@/server/services/common";
import { convertCustomRequest } from "@/server/services/custom-requests-admin";
import { submitCustomRequest } from "@/server/services/custom-requests-public";
import { deleteCustomerPii, getCustomerMetrics, getCustomerProfile, listCustomers, mergeCustomers, updateCustomer } from "@/server/services/customers-admin";
import * as admin from "@/server/services/orders-admin";
import { submitReview } from "@/server/services/reviews-public";
import { requestTrackingLink } from "@/server/services/public-orders";
import { testSql, type TestSql } from "../support/db";
import { adminSession, completeOrder, deleteOrdersByNumber, type Line, orderItemsOf, orderRow, payOrder, pickLines, submitOrder as submitOrderRaw, testIp, uniq } from "../support/order-flow";

const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; html: string; text: string; idempotencyKey: string }[] }));
vi.mock("@/lib/email", () => ({
  getEmailSender: () => ({
    async send(m: { to: string; subject: string; html: string; text: string; idempotencyKey: string }) {
      mail.sent.push(m);
      return { status: "sent", providerId: "test-provider-id" };
    },
  }),
}));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {}, after: (fn: () => unknown) => void fn() }));

let sql: TestSql;
let session: AdminSession;
let lines: Line[];
const PREFIX = "zz-crm-cust";
const PHONE_PREFIX = "+1613555";
const orderNumbers: number[] = [];
const createdProducts: string[] = [];
async function submitOrder(l: Line[], c: Record<string, unknown>) {
  const r = await submitOrderRaw(l, c);
  orderNumbers.push(r.number);
  return r;
}
let phoneCounter = 0;
const phone = () => `613-555-${String(300 + phoneCounter++).padStart(4, "0")}`;

async function code<T>(p: Promise<T>): Promise<string> {
  try {
    await p;
    return "OK";
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    if (e instanceof InputError) return "VALIDATION";
    throw e;
  }
}

const contact = (over: Record<string, unknown> = {}) => ({ firstName: "Carla", lastName: "Customer", email: `${PREFIX}-${uniq()}@example.test`, preferredContact: "email", ...over });
const customerOfOrder = async (number: number) => (await orderRow(number)).customerId;

beforeAll(async () => {
  sql = testSql();
  session = await adminSession();
  lines = await pickLines([
    ["oversized-plain-tee", 2],
    ["fleece-pullover-hoodie", 1],
    ["minimal-leather-sneakers", 1],
  ]);
});

beforeEach(() => {
  mail.sent.length = 0;
});

afterAll(async () => {
  const owners = (await sql`select distinct customer_id from orders where number = any(${orderNumbers})`).map((r) => r.customer_id as string);
  await deleteOrdersByNumber(sql, orderNumbers);
  const customerIds = [
    ...new Set([
      ...owners,
      ...(await sql`select id from customers where email like ${PREFIX + "-%"} or phone_e164 like ${PHONE_PREFIX + "%"}`).map((r) => r.id as string),
    ]),
  ];
  if (customerIds.length) {
    // Records merged into those (their PII may have been erased, so the prefixes no longer match).
    customerIds.push(...(await sql`select id from customers where merged_into_id = any(${customerIds})`).map((r) => r.id as string));
    const reqIds = (await sql`select id from custom_requests where customer_id = any(${customerIds})`).map((r) => r.id as string);
    if (reqIds.length) {
      await sql`delete from email_log where custom_request_id = any(${reqIds})`;
      await sql`delete from custom_requests where id = any(${reqIds})`;
    }
    if (createdProducts.length) await sql`delete from products where id = any(${createdProducts})`;
    await sql`update customers set merged_into_id = null where id = any(${customerIds})`;
    await sql`delete from customers where id = any(${customerIds})`;
  }
  await sql.end();
});

describe("customer profile metrics", () => {
  it("equal the underlying orders: spend = payments - refunds, product count, active orders, last order, profits", async () => {
    const email = `${PREFIX}-${uniq()}@example.test`;
    const c = contact({ email, phone: phone() });
    const o1 = await submitOrder(lines, c);
    const o2 = await submitOrder(lines, c);
    const o3 = await submitOrder(lines, c);
    const customerId = await customerOfOrder(o1.number);
    expect(await customerOfOrder(o2.number)).toBe(customerId);
    expect(await customerOfOrder(o3.number)).toBe(customerId);

    // o1: completed (paid in full). o2: paid, one line refunded. o3: still a request.
    const done = await completeOrder(session, sql, o1.number);
    const paid2 = await payOrder(session, o2.number);
    const its2 = await orderItemsOf(paid2.orderId);
    const refunded = its2[2]!;
    await admin.cancelItem(session, { orderItemId: refunded.id, reason: "Out of stock", refundAmount: (refunded.lineTotalCents / 100).toFixed(2) });

    const m = await getCustomerMetrics(customerId);

    // Independent computation straight from the rows.
    const orders = await db.select().from(schema.orders).where(eq(schema.orders.customerId, customerId));
    const orderIds = orders.map((o) => o.id);
    const payments = await db.select().from(schema.payments).where(inArray(schema.payments.orderId, orderIds));
    const adjustments = await db.select().from(schema.orderAdjustments).where(inArray(schema.orderAdjustments.orderId, orderIds));
    const items = await db.select().from(schema.orderItems).where(inArray(schema.orderItems.orderId, orderIds));
    const paidSum = payments.reduce((s, p) => s + p.amountCents, 0);
    const refundSum = adjustments.filter((a) => a.kind === "refund" && a.quoteRevision === null).reduce((s, a) => s - a.amountCents, 0);

    expect(paidSum).toBe(done.totalCents + paid2.totalCents);
    expect(refundSum).toBe(refunded.lineTotalCents);
    expect(m.paidCents).toBe(paidSum);
    expect(m.refundedCents).toBe(refundSum);
    expect(m.totalSpendCents).toBe(done.totalCents + paid2.totalCents - refunded.lineTotalCents);
    expect(m.orderCount).toBe(3);
    expect(m.activeOrders).toBe(orders.filter((o) => !["completed", "cancelled"].includes(o.status)).length);
    expect(m.activeOrders).toBe(2);
    const units = items.filter((i) => !["cancelled", "refunded"].includes(i.fulfillmentStatus)).reduce((s, i) => s + i.quantity, 0);
    expect(m.productCount).toBe(units);
    expect(m.productCount).toBe(4 + 4 - refunded.quantity + 4);
    expect(m.lastOrderAt?.getTime()).toBe(Math.max(...orders.map((o) => o.createdAt.getTime())));
    expect(m.lifetimeExpectedProfitCents).toBe(orders.filter((o) => o.paidAt && o.status !== "cancelled").reduce((s, o) => s + (o.expectedGrossProfitCents ?? 0), 0));
    expect(m.lifetimeActualProfitCents).toBe(orders.filter((o) => o.status === "completed").reduce((s, o) => s + (o.actualGrossProfitCents ?? 0), 0));

    const profile = (await getCustomerProfile(customerId))!;
    expect(profile.metrics).toEqual(m);
    expect(profile.orders.map((o) => o.number).sort()).toEqual([o1.number, o2.number, o3.number].sort());
    expect(profile.customer.email).toBe(email);
    expect(await getCustomerProfile("nope")).toBeNull();
    expect(await getCustomerProfile(randomUUID())).toBeNull();
  });

  it("a customer with no orders has zeroed metrics", async () => {
    const email = `${PREFIX}-${uniq()}@example.test`;
    const r = await submitCustomRequest({ contact: contact({ email }), itemName: "Thing", budgetBucket: "no_strict", imageUploadIds: [], turnstileToken: "t" }, { ip: testIp() });
    expect(r.ok).toBe(true);
    const [cust] = await sql`select id from customers where email_normalized = ${email}`;
    const m = await getCustomerMetrics(cust!.id as string);
    expect(m).toEqual({ orderCount: 0, totalSpendCents: 0, paidCents: 0, refundedCents: 0, productCount: 0, activeOrders: 0, lastOrderAt: null, lifetimeExpectedProfitCents: 0, lifetimeActualProfitCents: 0 });
  });
});

describe("customer list, edit", () => {
  it("searches by name, email and phone digits; excludes merged records; paginates", async () => {
    const unique = uniq();
    const letters = unique.replace(/[0-9]/g, (d) => "abcdefghij"[Number(d)]!);
    const email = `${PREFIX}-${unique}@example.test`;
    const ph = phone();
    await submitOrder(lines, contact({ firstName: `Zelda${letters}`, email, phone: ph }));
    expect((await listCustomers({ q: `Zelda${letters}` })).rows.map((r) => r.email)).toEqual([email]);
    expect((await listCustomers({ q: unique })).rows).toHaveLength(1);
    expect((await listCustomers({ q: ph.replace(/\D/g, "").slice(-8) })).rows.map((r) => r.email)).toContain(email);
    const row = (await listCustomers({ q: email })).rows[0]!;
    expect(row.orderCount).toBe(1);
    expect(row.lastOrderAt).not.toBeNull();
    const all = await listCustomers({});
    expect(all.pageSize).toBe(25);
    expect(all.rows.length).toBeLessThanOrEqual(25);
    expect((await listCustomers({ q: "no-such-customer-zzz" })).total).toBe(0);
    expect((await listCustomers({ q: "%" })).rows.every((r) => `${r.firstName}${r.lastName}${r.email}${r.phone}`.includes("%"))).toBe(true);
  });

  it("edits a customer, normalizes contact keys, guards uniqueness and keeps PII out of the audit log", async () => {
    const a = await submitOrder(lines, contact({ phone: phone() }));
    const b = await submitOrder(lines, contact({ phone: phone() }));
    const idA = await customerOfOrder(a.number);
    const idB = await customerOfOrder(b.number);
    const [beforeB] = await db.select().from(schema.customers).where(eq(schema.customers.id, idB));

    const newEmail = `${PREFIX}-New.${uniq()}@Example.test`;
    await updateCustomer(session, { id: idA, firstName: "Renamed", lastName: "Person", email: newEmail, phone: "(613) 555-0399", preferredContact: "whatsapp", instagram: "renamed_ig", notes: "VIP" });
    const [after] = await db.select().from(schema.customers).where(eq(schema.customers.id, idA));
    expect(after).toMatchObject({ firstName: "Renamed", email: newEmail, emailNormalized: newEmail.toLowerCase(), phoneE164: "+16135550399", preferredContact: "whatsapp", instagram: "renamed_ig", notes: "VIP" });

    const audits = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, idA));
    const edit = audits.find((x) => x.action === "customer.update")!;
    expect((edit.after as { changedFields: string[] }).changedFields).toEqual(expect.arrayContaining(["firstName", "email", "phone", "notes"]));
    expect(JSON.stringify(edit)).not.toContain(newEmail);
    expect(JSON.stringify(edit)).not.toContain("0399");

    // Another customer's email/phone cannot be taken; the contact rules hold.
    const base = { id: idA, firstName: "Renamed", lastName: "Person", preferredContact: "email" as const };
    expect(await code(updateCustomer(session, { ...base, email: beforeB!.email!, phone: "" }))).toBe("VALIDATION");
    expect(await code(updateCustomer(session, { ...base, email: "", phone: "" }))).toBe("VALIDATION");
    expect(await code(updateCustomer(session, { ...base, email: "", phone: "613-555-0399" }))).toBe("VALIDATION"); // email contact needs an email
    expect(await code(updateCustomer(session, { ...base, email: newEmail, phone: "12" }))).toBe("VALIDATION");
    expect(await code(updateCustomer(session, { ...base, id: randomUUID(), email: newEmail }))).toBe("NOT_FOUND");
    const [unchanged] = await db.select().from(schema.customers).where(eq(schema.customers.id, idA));
    expect(unchanged!.email).toBe(newEmail);
  });
});

describe("merge duplicates", () => {
  it("re-points orders and requests, marks the source merged, audits, and keeps matching on the old email working", async () => {
    const srcEmail = `${PREFIX}-src-${uniq()}@example.test`;
    const tgtEmail = `${PREFIX}-tgt-${uniq()}@example.test`;
    const s1 = await submitOrder(lines, contact({ email: srcEmail, firstName: "Dup", lastName: "Licate" }));
    const t1 = await submitOrder(lines, contact({ email: tgtEmail, firstName: "Dup", lastName: "Licate" }));
    const sourceId = await customerOfOrder(s1.number);
    const targetId = await customerOfOrder(t1.number);
    expect(sourceId).not.toBe(targetId);
    const req = await submitCustomRequest({ contact: contact({ email: srcEmail }), itemName: "Source request", budgetBucket: "no_strict", imageUploadIds: [], turnstileToken: "t" }, { ip: testIp() });
    expect(req.ok).toBe(true);

    const dups = (await getCustomerProfile(sourceId))!.duplicates.map((d) => d.id);
    expect(dups).toContain(targetId);

    const before = await getCustomerMetrics(targetId);
    const srcBefore = await getCustomerMetrics(sourceId);
    const res = await mergeCustomers(session, { sourceId, targetId });
    expect(res).toEqual({ orders: 1, customRequests: 1 });

    expect(await customerOfOrder(s1.number)).toBe(targetId);
    const [src] = await db.select().from(schema.customers).where(eq(schema.customers.id, sourceId));
    expect(src!.mergedIntoId).toBe(targetId);
    expect((await db.select().from(schema.customRequests).where(eq(schema.customRequests.customerId, targetId))).map((r) => r.itemName)).toContain("Source request");
    expect((await getCustomerMetrics(sourceId)).orderCount).toBe(0);
    const after = await getCustomerMetrics(targetId);
    expect(after.orderCount).toBe(before.orderCount + srcBefore.orderCount);
    expect(after.productCount).toBe(before.productCount + srcBefore.productCount);
    expect((await getCustomerProfile(targetId))!.mergedFrom.map((m) => m.id)).toEqual([sourceId]);

    const audit = (await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, targetId))).find((a) => a.action === "customer.merge")!;
    expect(audit.adminId).toBe(session.adminId);
    expect(audit.after).toMatchObject({ targetId, orders: 1, customRequests: 1 });
    expect(JSON.stringify(audit)).not.toContain(srcEmail);

    // The old email still resolves, now to the surviving customer (D-26 follows merged_into_id).
    const again = await submitOrder(lines, contact({ email: srcEmail }));
    expect(await customerOfOrder(again.number)).toBe(targetId);
    // Merged records are hidden from the list and cannot be edited or merged again.
    expect((await listCustomers({ q: srcEmail })).rows).toHaveLength(0);
    expect(await code(mergeCustomers(session, { sourceId, targetId }))).toBe("CONFLICT");
    expect(await code(mergeCustomers(session, { sourceId: targetId, targetId: sourceId }))).toBe("CONFLICT");
    expect(await code(updateCustomer(session, { id: sourceId, firstName: "X", lastName: "Y", email: srcEmail, phone: "", preferredContact: "email" }))).toBe("CONFLICT");
  });

  it("validates input and authorization", async () => {
    const a = await customerOfOrder((await submitOrder(lines, contact())).number);
    expect(await code(mergeCustomers(session, { sourceId: a, targetId: a }))).toBe("VALIDATION");
    expect(await code(mergeCustomers(session, { sourceId: a, targetId: randomUUID() }))).toBe("NOT_FOUND");
    expect(await code(mergeCustomers(session, { sourceId: "x", targetId: a }))).toBe("VALIDATION");
    const stranger: AdminSession = { adminId: randomUUID(), authUserId: randomUUID(), email: "nobody@example.test", displayName: null };
    const b = await customerOfOrder((await submitOrder(lines, contact())).number);
    expect(await code(mergeCustomers(stranger, { sourceId: a, targetId: b }))).toBe("UNAUTHORIZED");
    expect(await code(updateCustomer(stranger, { id: a, firstName: "A", lastName: "B", email: "a@example.test", phone: "", preferredContact: "email" }))).toBe("UNAUTHORIZED");
    expect(await code(deleteCustomerPii(stranger, { id: a, confirm: true }))).toBe("UNAUTHORIZED");
    const [still] = await db.select().from(schema.customers).where(eq(schema.customers.id, a));
    expect(still!.mergedIntoId).toBeNull();
    expect(still!.firstName).not.toBe("Deleted");
  });
});

describe("delete personal data (D-P5)", () => {
  it("anonymizes the customer, keeps financial rows, hides the review name, and needs explicit confirmation", async () => {
    const email = `${PREFIX}-pii-${uniq()}@example.test`;
    const c = contact({ email, firstName: "Erase", lastName: "Me", phone: phone(), preferredContact: "email", instagram: "erase_me" });
    const o = await submitOrder(lines, c);
    const customerId = await customerOfOrder(o.number);
    await db.update(schema.customers).set({ notes: "calls after 6pm" }).where(eq(schema.customers.id, customerId));
    const done = await completeOrder(session, sql, o.number);
    const [item] = await orderItemsOf(done.orderId);
    const rev = await submitReview({ orderNumber: o.number, token: o.token, orderItemId: item!.id, stars: 5, qualityRating: 4, valueRating: 5, fitFeedback: "true_to_size", text: "Great", imageUploadIds: [] }, { ip: testIp() });
    expect(rev.ok).toBe(true);
    const [review] = await db.select().from(schema.reviews).where(eq(schema.reviews.orderItemId, item!.id));
    expect(review!.displayName).toBe("Erase M.");

    // D-D22: a converted custom request with a photo, from the same customer.
    const [cat] = await sql`select id from categories limit 1`;
    const link = `https://example.com/${uniq()}`;
    const reqRes = await submitCustomRequest({ contact: contact({ email }), itemName: "Erase request", link, notes: "my size is 42", qualityPreference: "best stitching", categoryId: cat!.id as string, budgetBucket: "no_strict", imageUploadIds: [], turnstileToken: "t" }, { ip: testIp() });
    expect(reqRes.ok).toBe(true);
    const [reqRow] = await db.select().from(schema.customRequests).where(eq(schema.customRequests.customerId, customerId));
    await db.insert(schema.customRequestImages).values({ customRequestId: reqRow!.id, storageKey: `custom-request/${randomUUID()}`, mime: "image/webp", bytes: 1 });
    await convertCustomRequest(session, { id: reqRow!.id });
    const productId = (await db.select().from(schema.customRequests).where(eq(schema.customRequests.id, reqRow!.id)))[0]!.convertedProductId!;
    await sql`update product_internal set notes = notes || ${" Admin: supplier A looks good"} where product_id = ${productId}`;
    createdProducts.push(productId);
    expect((await db.select().from(schema.emailLog).where(eq(schema.emailLog.customRequestId, reqRow!.id))).length).toBeGreaterThan(0);

    const metricsBefore = await getCustomerMetrics(customerId);
    const orderBefore = await orderRow(o.number);
    const paymentsBefore = await db.select().from(schema.payments).where(eq(schema.payments.orderId, done.orderId));

    expect(await code(deleteCustomerPii(session, { id: customerId, confirm: false }))).toBe("VALIDATION");
    expect(await code(deleteCustomerPii(session, { id: customerId }))).toBe("VALIDATION");
    expect(await code(deleteCustomerPii(session, { id: randomUUID(), confirm: true }))).toBe("NOT_FOUND");
    expect((await db.select().from(schema.customers).where(eq(schema.customers.id, customerId)))[0]!.firstName).toBe("Erase");

    expect(await deleteCustomerPii(session, { id: customerId, confirm: true })).toEqual({ customers: 1 });
    const [gone] = await db.select().from(schema.customers).where(eq(schema.customers.id, customerId));
    expect(gone).toMatchObject({ firstName: "Deleted", lastName: "Deleted", email: null, emailNormalized: null, phone: null, phoneE164: null, instagram: null, notes: null });
    expect(gone!.piiDeletedAt).not.toBeNull();

    // Financial history is untouched.
    expect(await getCustomerMetrics(customerId)).toEqual(metricsBefore);
    const orderAfter = await orderRow(o.number);
    expect(orderAfter).toMatchObject({ customerId, quotedTotalCents: orderBefore.quotedTotalCents, status: "completed" });
    expect(await db.select().from(schema.payments).where(eq(schema.payments.orderId, done.orderId))).toEqual(paymentsBefore);
    // The review stays, anonymized.
    const [reviewAfter] = await db.select().from(schema.reviews).where(eq(schema.reviews.orderItemId, item!.id));
    expect(reviewAfter).toMatchObject({ stars: 5, displayName: "Verified buyer" });

    // D-D22: email recipient hashes cleared, request photos gone, copied customer text stripped from the product.
    const logs = [...(await db.select().from(schema.emailLog).where(eq(schema.emailLog.orderId, done.orderId))), ...(await db.select().from(schema.emailLog).where(eq(schema.emailLog.customRequestId, reqRow!.id)))];
    expect(logs.length).toBeGreaterThan(1);
    expect(logs.every((l) => l.toEmailHash === "erased")).toBe(true);
    expect(await db.select().from(schema.customRequestImages).where(eq(schema.customRequestImages.customRequestId, reqRow!.id))).toEqual([]);
    const [pi] = await db.select().from(schema.productInternal).where(eq(schema.productInternal.productId, productId));
    expect(pi!.notes).not.toContain(link);
    expect(pi!.notes).not.toContain("my size is 42");
    expect(pi!.notes).not.toContain("best stitching");
    expect(pi!.notes).toContain("Converted from custom request");
    expect(pi!.notes).toContain("Admin: supplier A looks good");

    // The audit trail does not hold the erased values.
    const audits = JSON.stringify(await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, customerId)));
    expect(audits).not.toContain(email);
    expect(audits).toContain("customer.pii_deleted");

    // Track-order lookups with the old email no longer match; the same email later creates a new customer.
    mail.sent.length = 0;
    expect(await requestTrackingLink({ orderNumber: o.number, email, turnstileToken: "t" }, { ip: testIp() })).toEqual({ ok: true, data: { sent: true } });
    expect(mail.sent).toHaveLength(0);
    const fresh = await submitOrder(lines, contact({ email }));
    expect(await customerOfOrder(fresh.number)).not.toBe(customerId);

    // The profile page can still render the anonymized record, and editing it is refused.
    const profile = (await getCustomerProfile(customerId))!;
    expect(profile.customer.piiDeletedAt).not.toBeNull();
    expect(profile.duplicates).toEqual([]);
    expect(await code(updateCustomer(session, { id: customerId, firstName: "A", lastName: "B", email: "a@example.test", phone: "", preferredContact: "email" }))).toBe("CONFLICT");
  });

  it("also erases records merged into the deleted customer", async () => {
    const e1 = `${PREFIX}-m1-${uniq()}@example.test`;
    const e2 = `${PREFIX}-m2-${uniq()}@example.test`;
    const a = await customerOfOrder((await submitOrder(lines, contact({ email: e1 }))).number);
    const b = await customerOfOrder((await submitOrder(lines, contact({ email: e2 }))).number);
    await mergeCustomers(session, { sourceId: a, targetId: b });
    expect(await deleteCustomerPii(session, { id: b, confirm: true })).toEqual({ customers: 2 });
    const rows = await db.select().from(schema.customers).where(inArray(schema.customers.id, [a, b]));
    expect(rows.every((r) => r.email === null && r.firstName === "Deleted")).toBe(true);
    // A merged source cannot be erased on its own.
    const c = await customerOfOrder((await submitOrder(lines, contact())).number);
    const d = await customerOfOrder((await submitOrder(lines, contact())).number);
    await mergeCustomers(session, { sourceId: c, targetId: d });
    expect(await code(deleteCustomerPii(session, { id: c, confirm: true }))).toBe("CONFLICT");
  });
});
