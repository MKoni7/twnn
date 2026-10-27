import "../support/load-env";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminSession } from "@/contracts/admin";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { IMAGE_WIDTHS } from "@/lib/client/images";
import { getStorage } from "@/lib/storage";
import { getReviewSummary, listApprovedReviews } from "@/server/public/reviews-core";
import { InputError } from "@/server/services/common";
import { currentTrackingPath } from "@/server/services/order-log";
import * as admin from "@/server/services/orders-admin";
import { getAdminOrder } from "@/server/services/orders-admin-queries";
import { getOrderPage } from "@/server/services/public-orders";
import { getReviewDashboardCount, listReviewsAdmin, moderateReview } from "@/server/services/reviews-admin";
import { findReviewableOrder, reviewDisplayName, submitReview } from "@/server/services/reviews-public";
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

import { POST as uploadReviewImage } from "@/app/api/uploads/review-image/route";

let sql: TestSql;
let session: AdminSession;
let lines: Line[];
const PREFIX = "zz-crm-rev";
const orderNumbers: number[] = [];
const storageKeys: string[] = [];

async function submitOrder(l: Line[], c: Record<string, unknown>) {
  const r = await submitOrderRaw(l, c);
  orderNumbers.push(r.number);
  return r;
}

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

const contact = (over: Record<string, unknown> = {}) => ({ firstName: "Ana", lastName: "Tester", email: `${PREFIX}-${uniq()}@example.test`, preferredContact: "email", ...over });
const png = (w = 320, h = 240) => sharp({ create: { width: w, height: h, channels: 3, background: "#48c" } }).png().toBuffer();
const jpegWithExif = () => sharp({ create: { width: 400, height: 300, channels: 3, background: "#c84" } }).withExif({ IFD0: { ImageDescription: "private-location-note" } }).jpeg().toBuffer();

async function uploadReview(fields: { orderNumber?: unknown; token?: unknown; file?: Uint8Array | null; type?: string }, ip = testIp()) {
  const form = new FormData();
  if (fields.file !== null) form.append("file", new Blob([(fields.file ?? (await png())) as BlobPart], { type: fields.type ?? "image/png" }), "photo.png");
  if (fields.orderNumber !== undefined) form.append("orderNumber", String(fields.orderNumber));
  if (fields.token !== undefined) form.append("token", String(fields.token));
  const res = await uploadReviewImage(new Request("http://localhost/api/uploads/review-image", { method: "POST", body: form, headers: { "x-real-ip": ip } }));
  return { status: res.status, body: (await res.json()) as { ok: boolean; uploadId?: string; error?: { code: string; message: string } } };
}

const review = (o: { number: number; token: string }, orderItemId: string, over: Record<string, unknown> = {}) => ({
  orderNumber: o.number,
  token: o.token,
  orderItemId,
  stars: 5,
  qualityRating: 4,
  valueRating: 5,
  fitFeedback: "true_to_size",
  text: "Fits well and arrived intact.",
  imageUploadIds: [],
  ...over,
});

async function completed(contactOver: Record<string, unknown> = {}) {
  const o = await submitOrder(lines, contact(contactOver));
  const done = await completeOrder(session, sql, o.number);
  const items = await orderItemsOf(done.orderId);
  return { ...o, orderId: done.orderId, items };
}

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
  const images = await sql`select ri.storage_key, ri.public_key from review_images ri join reviews r on r.id = ri.review_id join order_items oi on oi.id = r.order_item_id join orders o on o.id = oi.order_id where o.number = any(${orderNumbers})`;
  await deleteOrdersByNumber(sql, orderNumbers);
  const storage = getStorage();
  for (const i of images) {
    for (const w of IMAGE_WIDTHS) {
      await storage.delete("private", `${i.storage_key}/${w}.webp`).catch(() => {});
      if (i.public_key) await storage.delete("public", `${i.public_key}/${w}.webp`).catch(() => {});
    }
  }
  for (const k of storageKeys) for (const w of IMAGE_WIDTHS) await storage.delete("private", `${k}/${w}.webp`).catch(() => {});
  await sql`delete from pending_uploads where kind = 'review' and consumed_at is null`;
  if (owners.length) await sql`delete from customers where id = any(${owners})`;
  await sql.end();
});

// ── Token-gated eligibility ─────────────────────────────────────────────────

describe("review eligibility and the order page", () => {
  it("canReview is true only for active, unreviewed items of completed orders", async () => {
    const early = await submitOrder(lines, contact());
    expect((await getOrderPage(early.number, early.token))!.order.items.some((i) => i.canReview)).toBe(false);
    await payOrder(session, early.number);
    expect((await getOrderPage(early.number, early.token))!.order.items.some((i) => i.canReview)).toBe(false);

    const o = await completed();
    const page = (await getOrderPage(o.number, o.token))!;
    expect(page.order.status).toBe("completed");
    expect(page.order.items.every((i) => i.canReview)).toBe(true);

    const r = await submitReview(review(o, o.items[0]!.id), { ip: testIp() });
    expect(r).toEqual({ ok: true, data: { status: "pending" } });
    const after = (await getOrderPage(o.number, o.token))!;
    expect(after.order.items.find((i) => i.id === o.items[0]!.id)!.canReview).toBe(false);
    expect(after.order.items.filter((i) => i.canReview)).toHaveLength(2);
  });

  it("cancelled and refunded items cannot be reviewed", async () => {
    const o = await submitOrder(lines, contact());
    const paid = await payOrder(session, o.number);
    const its = await orderItemsOf(paid.orderId);
    await admin.cancelItem(session, { orderItemId: its[2]!.id, reason: "Out of stock", refundAmount: (its[2]!.lineTotalCents / 100).toFixed(2) });
    await admin.cancelItem(session, { orderItemId: its[1]!.id, reason: "Changed mind", refundAmount: null });
    await sql`update order_items set fulfillment_status = 'arrived' where order_id = ${paid.orderId} and fulfillment_status = 'queued'`;
    await admin.transitionOrder(session, { orderId: paid.orderId, action: "mark_ready", sendEmail: false, allowIncomplete: false });
    await admin.transitionOrder(session, { orderId: paid.orderId, action: "complete", sendEmail: false, allowIncomplete: true });

    const page = (await getOrderPage(o.number, o.token))!;
    expect(page.order.items.map((i) => i.canReview)).toEqual([true, false, false]);
    for (const idx of [1, 2]) expect((await submitReview(review(o, its[idx]!.id), { ip: testIp() })).ok).toBe(false);
    expect((await submitReview(review(o, its[0]!.id), { ip: testIp() })).ok).toBe(true);
  });
});

describe("submitReview", () => {
  it("accepts a review through a valid token, stores it pending with the D-P9 display name, and audits it", async () => {
    const o = await completed({ firstName: "Mira", lastName: "okafor" });
    const itemId = o.items[0]!.id;
    const r = await submitReview(review(o, itemId, { text: "  Lovely  " }), { ip: testIp() });
    expect(r).toEqual({ ok: true, data: { status: "pending" } });
    const [row] = await db.select().from(schema.reviews).where(eq(schema.reviews.orderItemId, itemId));
    expect(row).toMatchObject({ status: "pending", displayName: "Mira O.", stars: 5, qualityRating: 4, valueRating: 5, fitFeedback: "true_to_size", moderatedBy: null });
    expect(row!.productId).toBe(o.items[0]!.productId);
    const [audit] = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, row!.id));
    expect(audit).toMatchObject({ action: "review.submitted", adminId: null });
    expect(reviewDisplayName("Mira", "Okafor")).toBe("Mira O.");
    expect(reviewDisplayName("Deleted", "Deleted")).toBe("Verified buyer");
    expect(reviewDisplayName("Sam", "")).toBe("Sam");
  });

  it("one review per item: a second submission is a CONFLICT and changes nothing", async () => {
    const o = await completed();
    const itemId = o.items[1]!.id;
    expect((await submitReview(review(o, itemId), { ip: testIp() })).ok).toBe(true);
    const again = await submitReview(review(o, itemId, { stars: 1 }), { ip: testIp() });
    expect(!again.ok && again.error.code).toBe("CONFLICT");
    const rows = await db.select().from(schema.reviews).where(eq(schema.reviews.orderItemId, itemId));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.stars).toBe(5);
    // Concurrent double-submit also yields exactly one review.
    const fresh = o.items[2]!.id;
    const results = await Promise.all([submitReview(review(o, fresh), { ip: testIp() }), submitReview(review(o, fresh), { ip: testIp() })]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok && r.error.code === "CONFLICT")).toBeDefined();
  });

  it("every token or ownership failure is the same NOT_FOUND", async () => {
    const o = await completed();
    const other = await completed();
    const pending = await submitOrder(lines, contact());
    await payOrder(session, pending.number);
    const pendingItems = await orderItemsOf((await orderRow(pending.number)).id);
    const failures = [
      review({ number: o.number, token: other.token }, o.items[0]!.id), // another order's token
      review({ number: o.number, token: "A".repeat(43) }, o.items[0]!.id), // unknown token
      review({ number: o.number + 99999, token: o.token }, o.items[0]!.id), // unknown number
      review(o, other.items[0]!.id), // item of another order
      review(o, randomUUID()), // unknown item
      review(pending, pendingItems[0]!.id), // order not completed
    ];
    const outcomes = await Promise.all(failures.map((f) => submitReview(f, { ip: testIp() })));
    for (const r of outcomes) expect(r).toEqual({ ok: false, error: { code: "NOT_FOUND", message: "We couldn't find that order." } });
    // A revoked token no longer works.
    await admin.tokenAction(session, { orderId: o.orderId, action: "revoke", sendEmail: false });
    const revoked = await submitReview(review(o, o.items[0]!.id), { ip: testIp() });
    expect(!revoked.ok && revoked.error.code).toBe("NOT_FOUND");
    expect(await findReviewableOrder(o.number, o.token)).toBeNull();
    expect(await findReviewableOrder(other.number, other.token)).not.toBeNull();
    expect(await findReviewableOrder(pending.number, pending.token)).toBeNull();
    expect((await db.select().from(schema.reviews).where(inArray(schema.reviews.orderItemId, [...o.items.map((i) => i.id), ...pendingItems.map((i) => i.id)]))).length).toBe(0);
  });

  it("validates ratings, text length, unknown fields and the 6-image limit", async () => {
    const o = await completed();
    const id = o.items[0]!.id;
    for (const bad of [{ stars: 0 }, { stars: 6 }, { qualityRating: 2.5 }, { valueRating: "5" }, { fitFeedback: "tight" }, { text: "x".repeat(2001) }, { price: 1 }, { imageUploadIds: Array.from({ length: 7 }, () => randomUUID()) }, { orderItemId: "nope" }]) {
      const r = await submitReview(review(o, id, bad), { ip: testIp() });
      expect(!r.ok && r.error.code, JSON.stringify(bad)).toBe("VALIDATION");
    }
    expect((await db.select().from(schema.reviews).where(eq(schema.reviews.orderItemId, id))).length).toBe(0);
  });

  it("is rate limited per IP", async () => {
    const o = await completed();
    const ip = testIp();
    const codes: string[] = [];
    for (let i = 0; i < 21; i++) {
      const r = await submitReview(review(o, randomUUID()), { ip });
      codes.push(r.ok ? "OK" : r.error.code);
    }
    expect(codes.slice(0, 20).every((c) => c === "NOT_FOUND")).toBe(true);
    expect(codes[20]).toBe("RATE_LIMITED");
  });

  it("the database refuses reviews for items of orders that are not completed", async () => {
    const o = await submitOrder(lines, contact());
    const its = await orderItemsOf((await orderRow(o.number)).id);
    await expect(
      sql`insert into reviews (order_item_id, product_id, stars, quality_rating, value_rating, display_name) values (${its[0]!.id}, ${its[0]!.productId}, 5, 5, 5, 'X')`,
    ).rejects.toThrow();
  });
});

// ── Review photo upload route ───────────────────────────────────────────────

describe("review image upload route", () => {
  it("validates the token and completed state before processing anything", async () => {
    const o = await completed();
    const pending = await submitOrder(lines, contact());
    await payOrder(session, pending.number);
    const junk = Buffer.from("this is not an image at all");
    const before = (await sql`select count(*)::int as n from pending_uploads where kind = 'review'`)[0]!.n;

    const cases = [
      { orderNumber: o.number, token: "B".repeat(43) },
      { orderNumber: o.number + 99999, token: o.token },
      { orderNumber: "abc", token: o.token },
      { orderNumber: o.number, token: "short" },
      { orderNumber: o.number },
      { token: o.token },
      { orderNumber: pending.number, token: pending.token }, // not completed
    ];
    const results = await Promise.all(cases.map((c) => uploadReview({ ...c, file: junk })));
    for (const r of results) {
      // Garbage bytes would be a 415 if the image were looked at first: token checks win.
      expect(r.status).toBe(404);
      expect(r.body).toEqual({ ok: false, error: { code: "NOT_FOUND", message: "We couldn't find that order." } });
    }
    expect((await sql`select count(*)::int as n from pending_uploads where kind = 'review'`)[0]!.n).toBe(before);
  });

  it("stores photos privately as review pending uploads scoped to the order, and strips EXIF", async () => {
    const o = await completed();
    const r = await uploadReview({ orderNumber: o.number, token: o.token, file: await jpegWithExif(), type: "image/jpeg" });
    expect(r.status).toBe(201);
    expect(r.body.ok).toBe(true);
    const [p] = await db.select().from(schema.pendingUploads).where(eq(schema.pendingUploads.id, r.body.uploadId!));
    expect(p).toMatchObject({ kind: "review", scopeRef: String(o.number), consumedAt: null });
    storageKeys.push(p!.storageKey);
    expect(p!.storageKey).toMatch(/^review\/[0-9a-f-]{36}$/);
    const stored = (await getStorage().get("private", `${p!.storageKey}/800.webp`))!;
    expect((await sharp(stored).metadata()).exif).toBeUndefined();
    expect(await getStorage().get("public", `${p!.storageKey}/800.webp`)).toBeNull();

    const wrong = await uploadReview({ orderNumber: o.number, token: o.token, file: Buffer.from("%PDF-1.7 hello"), type: "image/jpeg" });
    expect(wrong.status).toBe(415);
    expect(wrong.body).toMatchObject({ ok: false, error: { code: "UNSUPPORTED_TYPE" } });
    const missing = await uploadReview({ orderNumber: o.number, token: o.token, file: null });
    expect(missing.status).toBe(400);
  });

  it("an upload made for one order cannot be attached to another order's review", async () => {
    const a = await completed();
    const b = await completed();
    const up = await uploadReview({ orderNumber: a.number, token: a.token });
    storageKeys.push((await db.select().from(schema.pendingUploads).where(eq(schema.pendingUploads.id, up.body.uploadId!)))[0]!.storageKey);
    const stolen = await submitReview(review(b, b.items[0]!.id, { imageUploadIds: [up.body.uploadId] }), { ip: testIp() });
    expect(!stolen.ok && stolen.error.code).toBe("NOT_FOUND");
    expect((await db.select().from(schema.reviews).where(eq(schema.reviews.orderItemId, b.items[0]!.id))).length).toBe(0);
    const mine = await submitReview(review(a, a.items[0]!.id, { imageUploadIds: [up.body.uploadId] }), { ip: testIp() });
    expect(mine.ok).toBe(true);
    // Single use.
    const reuse = await submitReview(review(a, a.items[1]!.id, { imageUploadIds: [up.body.uploadId] }), { ip: testIp() });
    expect(!reuse.ok && reuse.error.code).toBe("NOT_FOUND");
  });
});

// ── Moderation and public visibility (M7 AC1) ───────────────────────────────

describe("moderation: visible publicly only after approval, with Verified Purchase", () => {
  it("pending reviews are invisible; approval publishes text, rating and copied photos; rejection and take-down hide them again", async () => {
    const o = await completed({ firstName: "Lena", lastName: "Park" });
    const item = o.items[0]!;
    const up1 = await uploadReview({ orderNumber: o.number, token: o.token, file: await jpegWithExif(), type: "image/jpeg" });
    const up2 = await uploadReview({ orderNumber: o.number, token: o.token });
    expect(up1.body.ok && up2.body.ok).toBe(true);
    const submitted = await submitReview(review(o, item.id, { imageUploadIds: [up1.body.uploadId, up2.body.uploadId], text: "Nice quality" }), { ip: testIp() });
    expect(submitted.ok).toBe(true);
    const [rev] = await db.select().from(schema.reviews).where(eq(schema.reviews.orderItemId, item.id));
    const imgs = await db.select().from(schema.reviewImages).where(eq(schema.reviewImages.reviewId, rev!.id));
    expect(imgs).toHaveLength(2);
    expect(imgs.every((i) => i.publicKey === null)).toBe(true);

    const summaryBefore = await getReviewSummary(item.productId!);
    const visibleBefore = await listApprovedReviews(item.productId!);
    expect(visibleBefore.find((r) => r.id === rev!.id)).toBeUndefined();

    // Admin queue shows it with private photos; nothing public yet.
    const queue = await listReviewsAdmin({ status: "pending" });
    const entry = queue.rows.find((r) => r.id === rev!.id)!;
    expect(entry).toMatchObject({ productName: item.productName, orderNumber: o.number, displayName: "Lena P." });
    expect(entry.images).toHaveLength(2);
    for (const i of imgs) expect(await getStorage().get("public", `${i.storageKey}/800.webp`)).toBeNull();
    const pendingDirect = (await sql`select count(*)::int as n from reviews where status = 'pending'`)[0]!.n as number;
    expect(pendingDirect).toBeGreaterThanOrEqual(1);
    expect(await getReviewDashboardCount()).toBe(pendingDirect);

    const approved = await moderateReview(session, { id: rev!.id, decision: "approve" });
    expect(approved).toEqual({ status: "approved", productId: item.productId });
    const [after] = await db.select().from(schema.reviews).where(eq(schema.reviews.id, rev!.id));
    expect(after).toMatchObject({ status: "approved", moderatedBy: session.adminId });
    expect(after!.moderatedAt).not.toBeNull();
    const imgsAfter = await db.select().from(schema.reviewImages).where(eq(schema.reviewImages.reviewId, rev!.id));
    for (const i of imgsAfter) {
      expect(i.publicKey).toMatch(/^review\/[0-9a-f-]{36}$/);
      expect(i.publicKey).not.toBe(i.storageKey);
      for (const w of IMAGE_WIDTHS) {
        const pub = await getStorage().get("public", `${i.publicKey}/${w}.webp`);
        expect(pub, `${i.publicKey}/${w}`).not.toBeNull();
        const meta = await sharp(pub!).metadata();
        expect(meta.format).toBe("webp");
        expect(meta.exif).toBeUndefined();
        // The private original stays for re-moderation.
        expect(await getStorage().get("private", `${i.storageKey}/${w}.webp`)).not.toBeNull();
      }
    }

    const visible = await listApprovedReviews(item.productId!);
    const pub = visible.find((r) => r.id === rev!.id)!;
    expect(pub).toMatchObject({ displayName: "Lena P.", stars: 5, text: "Nice quality", verifiedPurchase: true });
    expect(pub.imageKeys.sort()).toEqual(imgsAfter.map((i) => i.publicKey!).sort());
    expect(JSON.stringify(pub)).not.toContain(imgs[0]!.storageKey);
    expect((await getReviewSummary(item.productId!)).count).toBe(summaryBefore.count + 1);

    expect(await code(moderateReview(session, { id: rev!.id, decision: "approve" }))).toBe("CONFLICT");

    // Take-down: hidden, public copies removed, private originals kept.
    expect(await moderateReview(session, { id: rev!.id, decision: "reject" })).toMatchObject({ status: "rejected" });
    expect((await listApprovedReviews(item.productId!)).find((r) => r.id === rev!.id)).toBeUndefined();
    for (const i of imgsAfter) {
      expect(await getStorage().get("public", `${i.publicKey}/800.webp`)).toBeNull();
      expect(await getStorage().get("private", `${i.storageKey}/800.webp`)).not.toBeNull();
    }
    expect((await db.select().from(schema.reviewImages).where(eq(schema.reviewImages.reviewId, rev!.id))).every((i) => i.publicKey === null)).toBe(true);
    // A rejected review can be approved later (fresh public copies).
    await moderateReview(session, { id: rev!.id, decision: "approve" });
    expect((await listApprovedReviews(item.productId!)).find((r) => r.id === rev!.id)?.imageKeys).toHaveLength(2);

    const audits = (await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, rev!.id))).map((a) => a.action);
    expect(audits).toEqual(expect.arrayContaining(["review.submitted", "review.approved", "review.rejected"]));
    // Rejecting is final for the customer: the item still counts as reviewed.
    const page = (await getOrderPage(o.number, o.token))!;
    expect(page.order.items.find((i) => i.id === item.id)!.canReview).toBe(false);
  });

  it("rejecting a pending review never publishes it; unknown ids and strangers are refused", async () => {
    const o = await completed();
    await submitReview(review(o, o.items[2]!.id), { ip: testIp() });
    const [rev] = await db.select().from(schema.reviews).where(eq(schema.reviews.orderItemId, o.items[2]!.id));
    const stranger: AdminSession = { adminId: randomUUID(), authUserId: randomUUID(), email: "nobody@example.test", displayName: null };
    expect(await code(moderateReview(stranger, { id: rev!.id, decision: "approve" }))).toBe("UNAUTHORIZED");
    expect(await code(moderateReview(session, { id: randomUUID(), decision: "approve" }))).toBe("NOT_FOUND");
    expect(await code(moderateReview(session, { id: rev!.id, decision: "maybe" }))).toBe("VALIDATION");
    expect((await db.select().from(schema.reviews).where(eq(schema.reviews.id, rev!.id)))[0]!.status).toBe("pending");

    await moderateReview(session, { id: rev!.id, decision: "reject" });
    expect((await listApprovedReviews(o.items[2]!.productId!)).find((r) => r.id === rev!.id)).toBeUndefined();
    expect((await listReviewsAdmin({ status: "rejected" })).rows.some((r) => r.id === rev!.id)).toBe(true);
    expect(await code(moderateReview(session, { id: rev!.id, decision: "reject" }))).toBe("CONFLICT");
  });

  it("a failed photo copy leaves the review pending and no public files behind", async () => {
    const o = await completed();
    const up = await uploadReview({ orderNumber: o.number, token: o.token });
    await submitReview(review(o, o.items[0]!.id, { imageUploadIds: [up.body.uploadId] }), { ip: testIp() });
    const [rev] = await db.select().from(schema.reviews).where(eq(schema.reviews.orderItemId, o.items[0]!.id));
    const [img] = await db.select().from(schema.reviewImages).where(eq(schema.reviewImages.reviewId, rev!.id));
    await getStorage().delete("private", `${img!.storageKey}/1600.webp`); // simulate a missing widest variant
    await expect(moderateReview(session, { id: rev!.id, decision: "approve" })).rejects.toThrow();
    expect((await db.select().from(schema.reviews).where(eq(schema.reviews.id, rev!.id)))[0]!.status).toBe("pending");
    expect((await db.select().from(schema.reviewImages).where(eq(schema.reviewImages.id, img!.id)))[0]!.publicKey).toBeNull();
    expect(await listApprovedReviews(o.items[0]!.productId!).then((l) => l.some((r) => r.id === rev!.id))).toBe(false);
  });
});

// ── D-D17: encrypted tracking token and working links in every email ────────

describe("encrypted tracking token (D-D17)", () => {
  const linkOf = (text: string) => /\/order\/(\d+)\?t=([A-Za-z0-9_-]{43})/.exec(text);

  it("stores only hash + ciphertext, round-trips, and every customer email carries the working link", async () => {
    const o = await submitOrder(lines, contact());
    const order = await orderRow(o.number);
    const [tok] = await db.select().from(schema.orderAccessTokens).where(eq(schema.orderAccessTokens.orderId, order.id));
    expect(tok!.tokenCiphertext).not.toBeNull();
    expect(tok!.tokenCiphertext!.length).toBe(1 + 12 + o.token.length + 16);
    expect(tok!.tokenCiphertext!.includes(Buffer.from(o.token))).toBe(false);
    expect(await currentTrackingPath(db, order.id)).toBe(`/order/${o.number}?t=${o.token}`);

    // D-D22: the order page carries no link; the admin reveals it on demand and the reveal is audited.
    const detail = (await getAdminOrder(o.number))!;
    expect(JSON.stringify(detail)).not.toContain(o.token);
    expect(detail.tokens.find((t) => !t.revokedAt)?.recoverable).toBe(true);
    expect(await admin.tokenAction(session, { orderId: order.id, action: "reveal" })).toEqual({ action: "reveal", path: `/order/${o.number}?t=${o.token}` });
    const audits = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, order.id));
    expect(audits.filter((a) => a.action === "order.token_revealed")).toHaveLength(1);
    expect(mail.sent[0]!.text).toContain(`/order/${o.number}?t=${o.token}`);

    mail.sent.length = 0;
    await admin.confirmQuote(session, { orderId: order.id, expectedRevision: 0, sendEmail: true });
    await admin.recordAcceptance(session, { orderId: order.id, revision: 1, note: "phone" });
    const total = (await orderRow(o.number)).quotedTotalCents!;
    await admin.recordPayment(session, { orderId: order.id, amount: (total / 100).toFixed(2), method: "etransfer", sendEmail: true });
    await admin.addOrderNote(session, { orderId: order.id, message: "Packing your items soon.", customerVisible: true, sendEmail: true });
    await sql`update order_items set fulfillment_status = 'arrived' where order_id = ${order.id} and fulfillment_status = 'queued'`;
    await admin.transitionOrder(session, { orderId: order.id, action: "mark_ready", sendEmail: true, allowIncomplete: false });
    await admin.resendOrderEmail(session, { orderId: order.id, template: "quote_confirmed" });

    const subjects = mail.sent.map((m) => m.subject);
    expect(subjects.some((s) => s.startsWith("Your quote for order"))).toBe(true);
    expect(subjects.some((s) => s.startsWith("Payment received"))).toBe(true);
    expect(subjects.some((s) => s.startsWith("Update on order"))).toBe(true);
    expect(subjects.some((s) => s.includes("is ready"))).toBe(true);
    expect(mail.sent.length).toBeGreaterThanOrEqual(5);
    for (const m of mail.sent) {
      const t = linkOf(m.text);
      expect(t, m.subject).not.toBeNull();
      expect(t![1]).toBe(String(o.number));
      expect(t![2]).toBe(o.token);
      expect(linkOf(m.html)![2]).toBe(o.token);
      expect(m.subject).not.toContain(o.token);
    }
    // The link in the email opens the order.
    expect(await getOrderPage(o.number, linkOf(mail.sent[0]!.text)![2]!)).not.toBeNull();
  });

  it("regenerating re-encrypts: new emails carry the new link, the old link dies; revoking clears the ciphertext", async () => {
    const o = await submitOrder(lines, contact());
    const order = await orderRow(o.number);
    const regen = await admin.tokenAction(session, { orderId: order.id, action: "regenerate", sendEmail: true });
    expect(regen.action).toBe("regenerate");
    const newToken = new URL((regen as { path: string }).path, "http://x.test").searchParams.get("t")!;
    expect(newToken).not.toBe(o.token);
    expect(await getOrderPage(o.number, o.token)).toBeNull();
    expect(linkOf(mail.sent.at(-1)!.text)![2]).toBe(newToken);
    expect(await currentTrackingPath(db, order.id)).toBe(`/order/${o.number}?t=${newToken}`);
    const rows = await db.select().from(schema.orderAccessTokens).where(eq(schema.orderAccessTokens.orderId, order.id));
    expect(rows.filter((r) => !r.revokedAt)).toHaveLength(1);
    expect(rows.filter((r) => r.revokedAt).every((r) => r.tokenCiphertext === null)).toBe(true);

    await admin.confirmQuote(session, { orderId: order.id, expectedRevision: 0, sendEmail: true });
    expect(linkOf(mail.sent.at(-1)!.text)![2]).toBe(newToken);

    await admin.tokenAction(session, { orderId: order.id, action: "revoke", sendEmail: false });
    expect(await currentTrackingPath(db, order.id)).toBeNull();
    expect(await admin.tokenAction(session, { orderId: order.id, action: "reveal" })).toEqual({ action: "reveal", path: null });
    await admin.resendOrderEmail(session, { orderId: order.id, template: "quote_confirmed" });
    const last = mail.sent.at(-1)!;
    expect(linkOf(last.text)).toBeNull();
    expect(last.text).toContain("/track");
  });

  it("a tampered or foreign ciphertext never yields a link and never breaks sending", async () => {
    const o = await submitOrder(lines, contact());
    const order = await orderRow(o.number);
    const other = await submitOrder(lines, contact());
    const otherOrder = await orderRow(other.number);
    const [mine] = await db.select().from(schema.orderAccessTokens).where(eq(schema.orderAccessTokens.orderId, order.id));
    const [theirs] = await db.select().from(schema.orderAccessTokens).where(eq(schema.orderAccessTokens.orderId, otherOrder.id));

    const flipped = Buffer.from(mine!.tokenCiphertext!);
    flipped[20] = flipped[20]! ^ 0xff;
    await db.update(schema.orderAccessTokens).set({ tokenCiphertext: flipped }).where(eq(schema.orderAccessTokens.id, mine!.id));
    expect(await currentTrackingPath(db, order.id)).toBeNull();

    // Swapping in another row's valid ciphertext fails too (bound to the token hash).
    await db.update(schema.orderAccessTokens).set({ tokenCiphertext: theirs!.tokenCiphertext }).where(eq(schema.orderAccessTokens.id, mine!.id));
    expect(await currentTrackingPath(db, order.id)).toBeNull();

    mail.sent.length = 0;
    const result = await admin.resendOrderEmail(session, { orderId: order.id, template: "order_request_received" });
    expect(result.status).toBe("sent");
    expect(linkOf(mail.sent[0]!.text)).toBeNull();
    expect(mail.sent[0]!.text).not.toContain(other.token);
  });
});
