import "../support/load-env";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminSession } from "@/contracts/admin";
import { grams } from "@/contracts/money";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { recommendedPrice, standardLogisticsEstimate } from "@/domain";
import { fen } from "@/contracts/money";
import { resetServerEnvCache } from "@/lib/env";
import { InputError } from "@/server/services/common";
import { expireDueQuotes } from "@/server/services/order-lifecycle";
import { sendOrderEmail } from "@/server/services/order-email";
import * as admin from "@/server/services/orders-admin";
import { getAdminOrder, getOrderDashboardCounts, listOrders } from "@/server/services/orders-admin-queries";
import { loadSettingsVersion } from "@/server/services/pricing";
import { acceptQuote, getOrderPage, quoteCart, requestTrackingLink, submitOrderRequest } from "@/server/services/public-orders";
import { testSql, type TestSql } from "../support/db";

// ── Controllable email adapter and event-write fault injection ──────────────
const mail = vi.hoisted(() => ({ failNext: false, sent: [] as { to: string; subject: string; html: string; text: string; idempotencyKey: string }[] }));
vi.mock("@/lib/email", () => ({
  getEmailSender: () => ({
    async send(m: { to: string; subject: string; html: string; text: string; idempotencyKey: string }) {
      if (mail.failNext) throw new Error("Email provider error: simulated outage");
      mail.sent.push(m);
      return { status: "sent", providerId: "test-provider-id" };
    },
  }),
}));
// Route handlers call connection(), which only works inside a Next request scope.
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("@/server/services/order-log", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/order-log")>();
  return { ...actual, recordOrderEvent: vi.fn(actual.recordOrderEvent) };
});
import * as orderLog from "@/server/services/order-log";

let sql: TestSql;
let session: AdminSession;
const PREFIX = "zz-orders-test";
const ip = () => `198.51.100.${Math.floor(Math.random() * 250) + 1}-${randomUUID().slice(0, 6)}`;
const uniq = () => randomUUID().slice(0, 8);

type Line = { productId: string; tierId: string; variantId: string; quantity: number };
let lines: Line[] = [];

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

const contact = (over: Record<string, unknown> = {}) => ({
  firstName: "Ana",
  lastName: "Tester",
  email: `${PREFIX}-${uniq()}@example.test`,
  preferredContact: "email",
  ...over,
});

const tokenOf = (path: string) => new URL(path, "http://x.test").searchParams.get("t")!;

async function submit(over: Record<string, unknown> = {}, ctxIp = ip()) {
  const r = await submitOrderRequest({ lines, contact: contact(), turnstileToken: "test-token", urgent: false, ...over }, { ip: ctxIp });
  if (!r.ok) throw new Error(`submit failed: ${r.error.code} ${r.error.message}`);
  return { number: r.data.orderNumber, token: tokenOf(r.data.trackingPath), path: r.data.trackingPath };
}

async function orderRow(number: number) {
  const [o] = await db.select().from(schema.orders).where(eq(schema.orders.number, number));
  return o!;
}

async function items(number: number) {
  const o = await orderRow(number);
  return db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, o.id)).orderBy(schema.orderItems.lineNo);
}

/** Admin: save draft keeping every line, optionally tweaking the first unit price. */
async function saveDraft(number: number, over: Record<string, unknown> = {}) {
  const o = await orderRow(number);
  const its = (await items(number)).filter((i) => i.fulfillmentStatus !== "cancelled");
  return admin.updateQuote(session, {
    orderId: o.id,
    expectedRevision: o.quoteRevision,
    lines: its.map((i) => ({ orderItemId: i.id, quantity: i.quantity, unitPrice: null, remove: false })),
    shippingClass: "standard",
    logistics: ((o.quotedLogisticsCents ?? o.estLogisticsCents) / 100).toFixed(2),
    adjustments: [],
    ...over,
  });
}

const confirm = async (number: number) => {
  const o = await orderRow(number);
  return admin.confirmQuote(session, { orderId: o.id, expectedRevision: o.quoteRevision, sendEmail: true });
};

beforeAll(async () => {
  sql = testSql();
  const [row] = await db.select().from(schema.admins).where(eq(schema.admins.active, true)).limit(1);
  session = { adminId: row!.id, authUserId: row!.authUserId, email: row!.email, displayName: row!.displayName };

  // Three real, orderable lines from the seed: tee (compact), hoodie, sneakers.
  const pick = async (slug: string, qty: number): Promise<Line> => {
    const [p] = await db.select().from(schema.products).where(eq(schema.products.slug, slug));
    const [tier] = await db.select().from(schema.productQualityTiers).where(eq(schema.productQualityTiers.productId, p!.id)).orderBy(schema.productQualityTiers.sortOrder);
    const variants = await db.select().from(schema.productVariants).where(eq(schema.productVariants.productId, p!.id));
    const variant = variants.find((v) => v.active && v.availability === "available")!;
    return { productId: p!.id, tierId: tier!.id, variantId: variant.id, quantity: qty };
  };
  lines = [await pick("oversized-plain-tee", 2), await pick("fleece-pullover-hoodie", 1), await pick("minimal-leather-sneakers", 1)];
});

beforeEach(() => {
  mail.failNext = false;
  mail.sent.length = 0;
});

afterAll(async () => {
  // FK order; paid orders are un-paid first because the item-freeze trigger rejects deletes of paid orders' items.
  const ids = (await sql`select o.id from orders o join customers c on c.id = o.customer_id where c.email like ${PREFIX + "-%"} or c.phone_e164 like '+1416555%'`).map((r) => r.id as string);
  if (ids.length) {
    await sql`update orders set status = 'request_submitted', paid_at = null where id = any(${ids})`;
    await sql`delete from email_log where order_id = any(${ids})`;
    await sql`delete from order_events where order_id = any(${ids})`;
    await sql`delete from order_adjustments where order_id = any(${ids})`;
    await sql`delete from payments where order_id = any(${ids})`;
    await sql`delete from order_access_tokens where order_id = any(${ids})`;
    await sql`delete from order_items where order_id = any(${ids})`;
    await sql`delete from orders where id = any(${ids})`;
  }
  await sql`delete from customers where email like ${PREFIX + "-%"} or phone_e164 like '+1416555%'`;
  await sql.end();
});

// ── quoteCart ───────────────────────────────────────────────────────────────

describe("quoteCart", () => {
  it("returns engine-priced lines, subtotal, logistics and total", async () => {
    const r = await quoteCart({ lines });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const settings = await loadSettingsVersion(db);
    const tiers = await db.select().from(schema.productQualityTiers).where(inArray(schema.productQualityTiers.id, lines.map((l) => l.tierId)));
    const price = (id: string) => tiers.find((t) => t.id === id)!.currentPriceCents!;
    const subtotal = lines.reduce((s, l) => s + price(l.tierId) * l.quantity, 0);
    expect(r.data.subtotalCents).toBe(subtotal);
    // Seeded weights: tee 365 g (category default), hoodie 830 g, sneakers 1320 g.
    const logistics = standardLogisticsEstimate({
      lines: [
        { unitWeightG: grams(365), quantity: 2 },
        { unitWeightG: grams(830), quantity: 1 },
        { unitWeightG: grams(1320), quantity: 1 },
      ],
      shipping: settings.data.shipping,
    });
    expect(r.data.estimatedLogisticsCents).toBe(logistics.estimateCents);
    expect(r.data.estimatedTotalCents).toBe(subtotal + logistics.estimateCents);
    expect(r.data.hasBlockingIssues).toBe(false);
    expect(r.data.lines.every((l) => l.issue === null && l.unitPriceCents === price(l.tierId))).toBe(true);
  });

  it("flags unknown, inactive, unavailable (blocking) and check-availability (non-blocking) lines", async () => {
    const [draft] = await db.select().from(schema.products).where(eq(schema.products.slug, "cropped-pullover-hoodie"));
    const [dTier] = await db.select().from(schema.productQualityTiers).where(eq(schema.productQualityTiers.productId, draft!.id));
    const [dVar] = await db.select().from(schema.productVariants).where(eq(schema.productVariants.productId, draft!.id));
    const variantId = lines[0]!.variantId;
    try {
      await sql`update product_variants set availability = 'check_availability' where id = ${variantId}`;
      const check = await quoteCart({ lines: [lines[0]!] });
      expect(check.ok && check.data.lines[0]!.issue).toBe("CHECK_AVAILABILITY");
      expect(check.ok && check.data.hasBlockingIssues).toBe(false);
      expect(check.ok && check.data.subtotalCents).toBeGreaterThan(0);

      await sql`update product_variants set availability = 'unavailable' where id = ${variantId}`;
      const un = await quoteCart({ lines: [lines[0]!] });
      expect(un.ok && un.data.lines[0]!.issue).toBe("UNAVAILABLE");
      expect(un.ok && un.data.hasBlockingIssues).toBe(true);
      expect(un.ok && un.data.subtotalCents).toBe(0);
      expect(un.ok && un.data.estimatedLogisticsCents).toBe(0);
    } finally {
      await sql`update product_variants set availability = 'available' where id = ${variantId}`;
    }
    const mixed = await quoteCart({
      lines: [
        { productId: randomUUID(), tierId: randomUUID(), variantId: randomUUID(), quantity: 1 },
        { productId: draft!.id, tierId: dTier!.id, variantId: dVar!.id, quantity: 1 },
        lines[1]!,
      ],
    });
    expect(mixed.ok && mixed.data.lines.map((l) => l.issue)).toEqual(["NOT_FOUND", "INACTIVE", null]);
    expect(mixed.ok && mixed.data.lines[1]!.productName).not.toContain("Cropped");
    expect(mixed.ok && mixed.data.subtotalCents).toBe(mixed.ok ? mixed.data.lines[2]!.lineTotalCents : -1);
  });

  it("rejects mismatched tier/variant for a product and forged fields", async () => {
    const wrong = await quoteCart({ lines: [{ ...lines[0]!, tierId: lines[1]!.tierId }] });
    expect(wrong.ok && wrong.data.lines[0]!.issue).toBe("NOT_FOUND");
    const forged = await quoteCart({ lines: [{ ...lines[0]!, unitPriceCents: 1 }] });
    expect(forged.ok).toBe(false);
    expect(!forged.ok && forged.error.code).toBe("VALIDATION");
  });
});

// ── submitOrderRequest ──────────────────────────────────────────────────────

describe("submitOrderRequest", () => {
  it("creates order, items with full snapshot, hashed token, event, audit and sends the email", async () => {
    const email = `${PREFIX}-${uniq()}@example.test`;
    const quote = await quoteCart({ lines });
    const { number, token } = await submit({ contact: contact({ email }), customerNote: "Please double check sizing" });
    const o = await orderRow(number);
    expect(o.status).toBe("request_submitted");
    expect(o.shippingClass).toBe("standard");
    expect(o.quoteRevision).toBe(0);
    expect(quote.ok && [o.estSubtotalCents, o.estLogisticsCents, o.estTotalCents]).toEqual(quote.ok ? [quote.data.subtotalCents, quote.data.estimatedLogisticsCents, quote.data.estimatedTotalCents] : []);
    expect(o.estWeightG).toBe(2 * 365 + 830 + 1320);
    expect(o.customerNote).toBe("Please double check sizing");

    const its = await items(number);
    expect(its).toHaveLength(3);
    const settings = await loadSettingsVersion(db);
    for (const it of its) {
      expect(it.settingsVersionId).toBe(settings.id);
      expect(it.fulfillmentStatus).toBe("pending");
      for (const col of [it.recommendedUnitPriceCents, it.estUnitCostFen, it.estUnitDomesticFen, it.estUnitAcquisitionCents, it.minProfitCents, it.estUnitWeightG]) expect(col).not.toBeNull();
      expect(it.pricingFxRate).not.toBeNull();
      expect(it.markupRate).not.toBeNull();
      expect(it.primarySourceId).not.toBeNull();
      expect(["actual", "variant", "product", "category"]).toContain(it.weightSource);
      expect(it.lineTotalCents).toBe(it.unitPriceCents * it.quantity);
      // Snapshot equals the engine output for the stored source cost.
      const rec = recommendedPrice({ costFen: fen(it.estUnitCostFen!), domesticFen: fen(it.estUnitDomesticFen!), valueTier: it.valueTier as "basic", fx: { internalCnyToCad: settings.data.fx.internalCnyToCad }, pricing: settings.data.pricing });
      expect(it.recommendedUnitPriceCents).toBe(rec.recommendedPriceCents);
      expect(it.estUnitAcquisitionCents).toBe(rec.acquisitionCents);
      expect(it.minProfitCents).toBe(rec.minimumProfitCents);
    }

    // Token: only the SHA-256 hash is stored.
    const toks = await db.select().from(schema.orderAccessTokens).where(eq(schema.orderAccessTokens.orderId, o.id));
    expect(toks).toHaveLength(1);
    expect(toks[0]!.revokedAt).toBeNull();
    expect(toks[0]!.tokenHash.equals(createHash("sha256").update(token).digest())).toBe(true);

    const events = await db.select().from(schema.orderEvents).where(eq(schema.orderEvents.orderId, o.id));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "status_change", fromStatus: null, toStatus: "request_submitted", customerVisible: true, actor: "customer" });
    const audits = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, o.id));
    expect(audits.map((a) => a.action)).toEqual(["order.submitted"]);
    expect(audits[0]!.ipHash).toMatch(/^[0-9a-f]{64}$/);

    // Email after commit: logged, idempotent, no token in the subject.
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]!.to).toBe(email);
    expect(mail.sent[0]!.subject).not.toContain(token);
    expect(mail.sent[0]!.text).toContain(token);
    const log = await db.select().from(schema.emailLog).where(eq(schema.emailLog.orderId, o.id));
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ template: "order_request_received", status: "sent", idempotencyKey: `order_request_received:${o.id}:submitted` });
    expect(log[0]!.toEmailHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(log)).not.toContain(email);
  });

  it("adds the [Urgent] marker and merges duplicate lines", async () => {
    const { number } = await submit({ urgent: true, customerNote: "Need by Friday", lines: [lines[0]!, { ...lines[0]!, quantity: 3 }] });
    const o = await orderRow(number);
    expect(o.customerNote).toBe("[Urgent] Need by Friday");
    const its = await items(number);
    expect(its).toHaveLength(1);
    expect(its[0]!.quantity).toBe(lines[0]!.quantity + 3);
    expect((await submit({ urgent: true })).number).toBeGreaterThan(number);
  });

  it("rejects forged prices/totals and unknown fields by schema (nothing is created)", async () => {
    const before = (await sql`select count(*)::int as n from orders`)[0]!.n as number;
    const base = { lines, contact: contact(), turnstileToken: "t", urgent: false };
    for (const forged of [
      { ...base, totalCents: 1 },
      { ...base, subtotalCents: 1 },
      { ...base, lines: [{ ...lines[0]!, unitPriceCents: 1 }] },
      { ...base, lines: [{ ...lines[0]!, priceCents: 1 }] },
      { ...base, logisticsCents: 0 },
      { ...base, contact: { ...contact(), adminNotes: "x" } },
      { ...base, lines: [{ ...lines[0]!, quantity: 21 }] },
    ]) {
      const r = await submitOrderRequest(forged, { ip: ip() });
      expect(r.ok).toBe(false);
      expect(!r.ok && r.error.code).toBe("VALIDATION");
    }
    expect((await sql`select count(*)::int as n from orders`)[0]!.n).toBe(before);
  });

  it("refuses requests containing unavailable lines", async () => {
    const r = await submitOrderRequest({ lines: [{ productId: randomUUID(), tierId: randomUUID(), variantId: randomUUID(), quantity: 1 }], contact: contact(), turnstileToken: "t", urgent: false }, { ip: ip() });
    expect(!r.ok && r.error.code).toBe("UNAVAILABLE");
  });

  it("is atomic: a failure after the order insert leaves nothing persisted", async () => {
    const email = `${PREFIX}-${uniq()}@example.test`;
    const beforeOrders = (await sql`select count(*)::int as n from orders`)[0]!.n as number;
    const beforeItems = (await sql`select count(*)::int as n from order_items`)[0]!.n as number;
    const beforeTokens = (await sql`select count(*)::int as n from order_access_tokens`)[0]!.n as number;
    vi.mocked(orderLog.recordOrderEvent).mockImplementationOnce(async () => {
      throw new Error("injected failure");
    });
    const r = await submitOrderRequest({ lines, contact: contact({ email }), turnstileToken: "t", urgent: false }, { ip: ip() });
    expect(!r.ok && r.error.code).toBe("INTERNAL");
    expect(!r.ok && r.error.message).not.toContain("injected");
    expect((await sql`select count(*)::int as n from orders`)[0]!.n).toBe(beforeOrders);
    expect((await sql`select count(*)::int as n from order_items`)[0]!.n).toBe(beforeItems);
    expect((await sql`select count(*)::int as n from order_access_tokens`)[0]!.n).toBe(beforeTokens);
    // The customer insert is part of the same transaction too.
    expect((await sql`select count(*)::int as n from customers where email = ${email}`)[0]!.n).toBe(0);
    expect(mail.sent).toHaveLength(0);
  });

  it("matches customers by normalized email, then E.164 phone, and never mutates the matched record (D-26, D-D18)", async () => {
    const email = `${PREFIX}-${uniq()}@example.test`;
    const a = await submit({ contact: contact({ email: email.toUpperCase().replace("@EXAMPLE.TEST", "@Example.test"), phone: "(416) 555-0101", preferredContact: "sms", instagram: "ana_ig" }) });
    const b = await submit({ contact: contact({ email, firstName: "Different", instagram: "other_ig", phone: undefined, preferredContact: "email" }) });
    const c = await submit({ contact: contact({ email: undefined, phone: "+1 416.555.0101", preferredContact: "sms" }) });
    const ids = await Promise.all([a, b, c].map(async (x) => (await orderRow(x.number)).customerId));
    expect(new Set(ids).size).toBe(1);
    const [cust] = await db.select().from(schema.customers).where(eq(schema.customers.id, ids[0]!));
    expect(cust!.emailNormalized).toBe(email.toLowerCase());
    expect(cust!.phoneE164).toBe("+14165550101");
    // Nothing from the later submissions leaked into the customer record.
    expect(cust).toMatchObject({ firstName: "Ana", preferredContact: "sms", instagram: "ana_ig" });
    // Each order keeps the details exactly as submitted; differences are flagged for the admin.
    const ob = await orderRow(b.number);
    expect(ob).toMatchObject({ contactFirstName: "Different", contactEmailNormalized: email.toLowerCase(), contactPhone: null, contactPreferred: "email", contactInstagram: "other_ig" });
    const events = await db.select().from(schema.orderEvents).where(eq(schema.orderEvents.orderId, ob.id));
    const flag = events.find((e) => e.type === "note" && !e.customerVisible);
    expect(flag?.message).toContain("Contact details differ");
    expect((await getAdminOrder(b.number))!.contactDifferences).toEqual(expect.arrayContaining(["name", "phone", "preferred contact", "instagram"]));
    expect((await getAdminOrder(a.number))!.contactDifferences).toEqual([]);
    // A phone that cannot be normalized is a field error.
    const bad = await submitOrderRequest({ lines, contact: contact({ phone: "555-0199" }), turnstileToken: "t", urgent: false }, { ip: ip() });
    expect(!bad.ok && bad.error.code).toBe("VALIDATION");
    expect(!bad.ok && bad.error.fieldErrors).toHaveProperty(["contact.phone"]);
  });

  it("D-D18 regression: a victim's phone plus an attacker's email never attaches that email to the customer or reaches the victim's links", async () => {
    const phone = "416-555-0188";
    const victim = await submit({ contact: contact({ email: undefined, phone, preferredContact: "sms" }) });
    const victimOrder = await orderRow(victim.number);
    mail.sent.length = 0;

    const attackerEmail = `${PREFIX}-attacker-${uniq()}@example.test`;
    const attack = await submit({ contact: contact({ email: attackerEmail, phone, preferredContact: "email", firstName: "Mallory" }) });
    const attackOrder = await orderRow(attack.number);
    expect(attackOrder.customerId).toBe(victimOrder.customerId);

    // The customer record is untouched: still no email, still the original preference.
    const [cust] = await db.select().from(schema.customers).where(eq(schema.customers.id, victimOrder.customerId));
    expect(cust).toMatchObject({ email: null, emailNormalized: null, firstName: "Ana", preferredContact: "sms" });

    // The attacker's own order emails go to the attacker's address, with the attacker's own link only.
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]!.to).toBe(attackerEmail);
    expect(mail.sent[0]!.text).toContain(attack.token);
    expect(mail.sent[0]!.text).not.toContain(victim.token);

    // Track Order with the attacker's email and the VICTIM's order number sends nothing.
    mail.sent.length = 0;
    const res = await requestTrackingLink({ orderNumber: victim.number, email: attackerEmail, turnstileToken: "t" }, { ip: ip() });
    expect(res).toEqual({ ok: true, data: { sent: true } });
    expect(mail.sent).toHaveLength(0);
    expect(await getOrderPage(victim.number, victim.token)).not.toBeNull();

    // Later admin emails for the victim's order never go to the attacker.
    await admin.confirmQuote(session, { orderId: victimOrder.id, expectedRevision: 0, sendEmail: true });
    expect(mail.sent.every((m) => m.to !== attackerEmail)).toBe(true);
  });

  it("rate limits per hashed IP (5/hour) before doing any work", async () => {
    const sameIp = ip();
    const call = () => submitOrderRequest({ lines: [{ productId: randomUUID(), tierId: randomUUID(), variantId: randomUUID(), quantity: 1 }], contact: contact(), turnstileToken: "t", urgent: false }, { ip: sameIp });
    const codes: string[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await call();
      codes.push(r.ok ? "OK" : r.error.code);
    }
    expect(codes).toEqual(["UNAVAILABLE", "UNAVAILABLE", "UNAVAILABLE", "UNAVAILABLE", "UNAVAILABLE", "RATE_LIMITED"]);
    const stored = await sql`select key_hash from rate_limit_hits where bucket = 'order_request'`;
    expect(stored.every((r) => /^[0-9a-f]{64}$/.test(r.key_hash as string))).toBe(true);
    expect(JSON.stringify(stored)).not.toContain(sameIp);
  });
});

// ── Token gating ────────────────────────────────────────────────────────────

describe("order access by token", () => {
  it("returns the page only for the exact number + active token; every other case is null / NOT_FOUND", async () => {
    const a = await submit();
    const b = await submit();
    const page = await getOrderPage(a.number, a.token);
    expect(page?.order.number).toBe(a.number);
    expect(page?.order.displayLabel).toBe("Request Submitted");
    expect(page?.order.totals.isEstimate).toBe(true);
    expect(page?.order.quote).toBeNull();
    expect(page?.order.items).toHaveLength(3);

    const wrong = randomBytes(32).toString("base64url");
    expect(await getOrderPage(a.number, wrong)).toBeNull(); // unknown token
    expect(await getOrderPage(a.number, "")).toBeNull(); // missing
    expect(await getOrderPage(a.number, "short")).toBeNull(); // malformed
    expect(await getOrderPage(b.number, a.token)).toBeNull(); // another order's token
    expect(await getOrderPage(a.number + 100000, a.token)).toBeNull(); // unknown number
    expect(await getOrderPage(Number.NaN, a.token)).toBeNull();

    const accept = (n: number, t: string) => acceptQuote({ orderNumber: n, token: t, revision: 1 }, { ip: ip() });
    for (const [n, t] of [[a.number, wrong], [b.number, a.token], [a.number + 100000, a.token]] as const) {
      const r = await accept(n, t);
      expect(!r.ok && r.error.code).toBe("NOT_FOUND");
    }
    // Identical failure shape for wrong token and unknown order.
    const r1 = await accept(a.number, wrong);
    const r2 = await accept(a.number + 100000, wrong);
    expect(r1).toEqual(r2);

    // A revoked token stops working immediately; so does a regenerated one.
    const o = await orderRow(a.number);
    const revoked = await admin.tokenAction(session, { orderId: o.id, action: "revoke", sendEmail: false });
    expect(revoked).toMatchObject({ action: "revoke", revoked: 1 });
    expect(await getOrderPage(a.number, a.token)).toBeNull();
    const r3 = await accept(a.number, a.token);
    expect(!r3.ok && r3.error.code).toBe("NOT_FOUND");

    const regen = await admin.tokenAction(session, { orderId: o.id, action: "regenerate", sendEmail: false });
    expect(regen.action).toBe("regenerate");
    const newToken = tokenOf((regen as { path: string }).path);
    expect(await getOrderPage(a.number, newToken)).not.toBeNull();
    expect(await getOrderPage(a.number, a.token)).toBeNull();
    const active = await db.select().from(schema.orderAccessTokens).where(eq(schema.orderAccessTokens.orderId, o.id));
    expect(active.filter((t) => !t.revokedAt)).toHaveLength(1);
  });

  it("never exposes private fields in the public view", async () => {
    const a = await submit();
    const page = await getOrderPage(a.number, a.token);
    const json = JSON.stringify(page);
    for (const needle of ["Seed Supplier", "costFen", "estUnit", "recommended", "markup", "minProfit", "pricingFx", "primarySource", "adminNotes", "expectedProfit", "customer", "email", "settingsVersion", "weight"]) {
      expect(json.toLowerCase()).not.toContain(needle.toLowerCase());
    }
  });
});

// ── Full quote → accept → pay flow ──────────────────────────────────────────

describe("order lifecycle", () => {
  it("request -> admin adjusts -> confirm -> revise -> stale accept -> accept -> pay -> paid with items queued", async () => {
    const { number, token } = await submit();
    const o = await orderRow(number);
    const its = await items(number);

    // Draft edits are admin-only until confirmed: change a price, remove a line, add a fee.
    const draft = await admin.updateQuote(session, {
      orderId: o.id,
      expectedRevision: 0,
      lines: [
        { orderItemId: its[0]!.id, quantity: 2, unitPrice: "20.00", remove: false },
        { orderItemId: its[1]!.id, quantity: 1, unitPrice: null, remove: false },
        { orderItemId: its[2]!.id, quantity: 1, unitPrice: null, remove: true },
      ],
      shippingClass: "standard",
      logistics: "18.00",
      adjustments: [{ kind: "fee", amount: "4.00", reason: "Customs handling", customerVisible: true }],
      adminNotes: "Customer asked about sizing",
    });
    expect(draft).toMatchObject({ status: "request_submitted", revision: 0, revised: false });
    expect(await getOrderPage(number, token)).toMatchObject({ order: { quote: null, totals: { isEstimate: true } } });

    const mid = await orderRow(number);
    expect(mid.quotedLogisticsCents).toBe(1800);
    expect(mid.adjustmentsTotalCents).toBe(400);
    const subtotal = 2 * 2000 + its[1]!.unitPriceCents;
    expect(mid.quotedSubtotalCents).toBe(subtotal);
    expect(mid.quotedTotalCents).toBe(subtotal + 1800 + 400);
    expect(mid.expectedGrossProfitCents).not.toBeNull();
    expect(mid.adminNotes).toBe("Customer asked about sizing");

    // Stale draft is rejected.
    expect(await code(admin.updateQuote(session, { orderId: o.id, expectedRevision: 3, lines: [], shippingClass: "standard", logistics: "1.00", adjustments: [] }))).toBe("CONFLICT");

    const conf = await confirm(number);
    expect(conf.revision).toBe(1);
    const afterConfirm = await orderRow(number);
    expect(afterConfirm.status).toBe("quote_confirmed");
    const days = (await loadSettingsVersion(db)).data.quotes.expiryDays;
    expect(Math.abs(afterConfirm.quoteExpiresAt!.getTime() - (Date.now() + days * 86400_000))).toBeLessThan(60_000);

    let page = await getOrderPage(number, token);
    expect(page?.order.status).toBe("quote_confirmed");
    expect(page?.order.quote).toMatchObject({ revision: 1, canAccept: true });
    expect(page?.order.totals).toMatchObject({ isEstimate: false, subtotalCents: subtotal, logisticsCents: 1800, adjustmentsCents: 400, totalCents: subtotal + 2200 });
    expect(page?.order.adjustments).toEqual([{ kind: "fee", amountCents: 400, reason: "Customs handling" }]);
    expect(page?.order.items.find((i) => i.id === its[2]!.id)?.fulfillmentStatus).toBe("cancelled");
    expect(mail.sent.at(-1)!.subject).toContain("quote");

    // Revising a confirmed quote creates revision 2 (revise_quote) and re-opens acceptance.
    const revised = await admin.updateQuote(session, {
      orderId: o.id,
      expectedRevision: 1,
      lines: [{ orderItemId: its[0]!.id, quantity: 2, unitPrice: "19.00", remove: false }, { orderItemId: its[1]!.id, quantity: 1, unitPrice: null, remove: false }],
      shippingClass: "standard",
      logistics: "18.00",
      adjustments: [],
    });
    expect(revised).toMatchObject({ status: "quote_confirmed", revision: 2, revised: true });

    // Customer holding the old revision is rejected.
    const stale = await acceptQuote({ orderNumber: number, token, revision: 1 }, { ip: ip() });
    expect(!stale.ok && stale.error.code).toBe("CONFLICT");
    expect((await orderRow(number)).status).toBe("quote_confirmed");

    const accepted = await acceptQuote({ orderNumber: number, token, revision: 2 }, { ip: ip() });
    expect(accepted).toEqual({ ok: true, data: { status: "awaiting_payment" } });
    const acc = await orderRow(number);
    expect(acc).toMatchObject({ status: "awaiting_payment", quoteAcceptedRevision: 2, quoteAcceptedVia: "tracking_link" });
    // Double submit is idempotent; accepting a different revision afterwards is not.
    expect((await acceptQuote({ orderNumber: number, token, revision: 2 }, { ip: ip() })).ok).toBe(true);
    const wrongAgain = await acceptQuote({ orderNumber: number, token, revision: 1 }, { ip: ip() });
    expect(wrongAgain.ok).toBe(false);

    page = await getOrderPage(number, token);
    expect(page?.order.displayLabel).toBe("Awaiting Payment");
    expect(page?.payment?.instructions.length).toBeGreaterThan(10);
    expect(page?.order.quote?.canAccept).toBe(false);

    // Partial payment does not advance the status; full payment does (D-04).
    const total = acc.quotedTotalCents!;
    const part = await admin.recordPayment(session, { orderId: o.id, amount: "10.00", method: "etransfer", reference: "A1", sendEmail: true });
    expect(part).toMatchObject({ status: "awaiting_payment", becamePaid: false, remainingCents: total - 1000 });
    expect(mail.sent.filter((m) => m.subject.startsWith("Payment received"))).toHaveLength(0);
    const full = await admin.recordPayment(session, { orderId: o.id, amount: ((total - 1000) / 100).toFixed(2), method: "cash", sendEmail: true });
    expect(full).toMatchObject({ status: "paid", becamePaid: true, remainingCents: 0 });
    const paid = await orderRow(number);
    expect(paid.status).toBe("paid");
    expect(paid.paidAt).not.toBeNull();
    const after = await items(number);
    expect(after.filter((i) => i.fulfillmentStatus === "queued")).toHaveLength(2);
    expect(after.find((i) => i.id === its[2]!.id)?.fulfillmentStatus).toBe("cancelled");
    expect(mail.sent.filter((m) => m.subject.startsWith("Payment received"))).toHaveLength(1);

    page = await getOrderPage(number, token);
    expect(page?.order.displayLabel).toContain("Paid");
    expect(page?.payment).toBeNull();

    // Snapshot freeze after payment: service rejects edits, the trigger rejects direct writes.
    expect(await code(saveDraft(number))).toBe("ILLEGAL_TRANSITION");
    await expect(sql`update order_items set unit_price_cents = 1 where id = ${its[0]!.id}`).rejects.toThrow(/immutable|frozen/);
    await expect(sql`delete from order_items where id = ${its[0]!.id}`).rejects.toThrow(/frozen/);
    // 0008: every estimate/quote figure on the paid order itself is frozen; other columns still update.
    for (const col of ["est_subtotal_cents", "est_logistics_cents", "est_total_cents", "est_weight_g", "quoted_subtotal_cents", "quoted_logistics_cents", "adjustments_total_cents", "quoted_total_cents"]) {
      await expect(sql`update orders set ${sql(col)} = coalesce(${sql(col)}, 0) + 1 where id = ${o.id}`, col).rejects.toThrow(/paid order are immutable/);
    }
    await sql`update orders set updated_at = now() where id = ${o.id}`;

    // Every status change wrote an event and an audit entry in its own transaction.
    const events = await db.select().from(schema.orderEvents).where(eq(schema.orderEvents.orderId, o.id)).orderBy(schema.orderEvents.createdAt);
    const transitions = events.filter((e) => e.toStatus && e.type !== "item_status_change").map((e) => `${e.fromStatus ?? "-"}>${e.toStatus}`);
    expect(transitions).toEqual(["->request_submitted", "request_submitted>quote_confirmed", "quote_confirmed>quote_confirmed", "quote_confirmed>awaiting_payment", "awaiting_payment>paid"]);
    const audits = (await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, o.id))).map((a) => a.action);
    for (const action of ["order.submitted", "order.quote_draft_saved", "order.quote_confirmed", "order.quote_revised", "order.quote_accepted", "order.payment_recorded", "order.paid"]) {
      expect(audits).toContain(action);
    }
    expect(events.filter((e) => e.type === "quote_confirmed")).toHaveLength(2);
    expect(events.filter((e) => e.type === "item_status_change" && e.toStatus === "queued")).toHaveLength(2);

    // Admin views load.
    const detail = await getAdminOrder(number);
    expect(detail?.paidCents).toBe(total);
    expect(detail?.quoteHistory).toHaveLength(2);
    expect(detail?.contactLinks.mailto).toContain("mailto:");
    const list = await listOrders({ tab: "paid", q: String(number) });
    expect(list.rows.map((r) => r.number)).toContain(number);
  });

  it("rejects illegal transitions with ILLEGAL_TRANSITION and leaves state unchanged", async () => {
    const { number } = await submit();
    const o = await orderRow(number);
    const id = o.id;
    expect(await code(admin.recordAcceptance(session, { orderId: id, revision: 1, note: "phone" }))).toBe("ILLEGAL_TRANSITION");
    expect(await code(admin.recordPayment(session, { orderId: id, amount: "5.00", method: "cash", sendEmail: false }))).toBe("ILLEGAL_TRANSITION");
    expect(await code(admin.transitionOrder(session, { orderId: id, action: "mark_ready", sendEmail: false, allowIncomplete: false }))).toBe("ILLEGAL_TRANSITION");
    expect(await code(admin.transitionOrder(session, { orderId: id, action: "complete", sendEmail: false, allowIncomplete: false }))).toBe("ILLEGAL_TRANSITION");
    expect(await code(admin.transitionOrder(session, { orderId: id, action: "reissue_quote", sendEmail: false, allowIncomplete: false }))).toBe("ILLEGAL_TRANSITION");
    expect(await code(admin.cancelItem(session, { orderItemId: (await items(number))[0]!.id, reason: "x", refundAmount: null }))).toBe("ILLEGAL_TRANSITION");
    expect((await orderRow(number)).status).toBe("request_submitted");

    await confirm(number);
    expect(await code(confirm(number))).toBe("ILLEGAL_TRANSITION");
    expect(await code(admin.recordPayment(session, { orderId: id, amount: "5.00", method: "cash", sendEmail: false }))).toBe("ILLEGAL_TRANSITION");

    // Admin-recorded acceptance, then the quote can't be accepted again by the customer.
    expect(await code(admin.recordAcceptance(session, { orderId: id, revision: 9, note: "phone" }))).toBe("CONFLICT");
    await admin.recordAcceptance(session, { orderId: id, revision: 1, note: "Agreed by WhatsApp" });
    expect(await orderRow(number)).toMatchObject({ status: "awaiting_payment", quoteAcceptedVia: "admin_recorded" });

    // Cancel works once; cancelling a cancelled order is illegal; a cancelled order is not payable.
    await admin.cancelOrder(session, { orderId: id, reason: "Customer changed their mind", sendEmail: true });
    const cancelled = await orderRow(number);
    expect(cancelled).toMatchObject({ status: "cancelled", cancelReason: "Customer changed their mind" });
    expect((await items(number)).every((i) => i.fulfillmentStatus === "cancelled")).toBe(true);
    expect(await code(admin.cancelOrder(session, { orderId: id, reason: "again", sendEmail: false }))).toBe("ILLEGAL_TRANSITION");
    expect(await code(admin.recordPayment(session, { orderId: id, amount: "5.00", method: "cash", sendEmail: false }))).toBe("ILLEGAL_TRANSITION");
    expect(mail.sent.some((m) => m.subject.includes("Order cancelled"))).toBe(true);
  });

  it("cancel/refund item after payment creates a negative refund adjustment; mark_ready guard; complete flow via DB-advanced items", async () => {
    const { number } = await submit();
    const o = await orderRow(number);
    await confirm(number);
    await admin.recordAcceptance(session, { orderId: o.id, revision: 1, note: "phone" });
    const total = (await orderRow(number)).quotedTotalCents!;
    await admin.recordPayment(session, { orderId: o.id, amount: (total / 100).toFixed(2), method: "etransfer", sendEmail: false });
    const its = await items(number);

    expect(await code(admin.transitionOrder(session, { orderId: o.id, action: "mark_ready", sendEmail: false, allowIncomplete: false }))).toBe("ILLEGAL_TRANSITION");
    expect(await code(admin.cancelItem(session, { orderItemId: its[0]!.id, reason: "x", refundAmount: "9999.00" }))).toBe("VALIDATION");

    const res = await admin.cancelItem(session, { orderItemId: its[2]!.id, reason: "Supplier out of stock", refundAmount: ((its[2]!.lineTotalCents) / 100).toFixed(2) });
    expect(res.refundedCents).toBe(its[2]!.lineTotalCents);
    const after = await items(number);
    expect(after.find((i) => i.id === its[2]!.id)).toMatchObject({ fulfillmentStatus: "refunded", cancelledReason: "Supplier out of stock" });
    const adj = await db.select().from(schema.orderAdjustments).where(eq(schema.orderAdjustments.orderId, o.id));
    expect(adj.find((a) => a.kind === "refund")).toMatchObject({ amountCents: -its[2]!.lineTotalCents, orderItemId: its[2]!.id, quoteRevision: null });
    expect(await code(admin.cancelItem(session, { orderItemId: its[2]!.id, reason: "again", refundAmount: null }))).toBe("ILLEGAL_TRANSITION");
    // The quote total (and the customer's tracking totals) are frozen.
    expect((await orderRow(number)).quotedTotalCents).toBe(total);

    // Warehouse tracking arrives in M6; simulate arrival directly to exercise the guard and completion.
    await sql`update order_items set fulfillment_status = 'arrived' where order_id = ${o.id} and fulfillment_status = 'queued'`;
    await admin.transitionOrder(session, { orderId: o.id, action: "mark_ready", sendEmail: true, allowIncomplete: false });
    expect((await orderRow(number)).status).toBe("ready");
    expect(mail.sent.some((m) => m.subject.includes("is ready"))).toBe(true);
    await admin.transitionOrder(session, { orderId: o.id, action: "complete", sendEmail: false, allowIncomplete: true });
    const done = await orderRow(number);
    expect(done.status).toBe("completed");
    expect(done.completedAt).not.toBeNull();
    expect(done.actualGrossProfitCents).toBeNull();
    const ev = await db.select().from(schema.orderEvents).where(eq(schema.orderEvents.orderId, o.id));
    expect(ev.find((e) => e.toStatus === "completed")?.data).toMatchObject({ actualProfit: null, incomplete: true });
    expect(await code(admin.cancelOrder(session, { orderId: o.id, reason: "late", sendEmail: false }))).toBe("ILLEGAL_TRANSITION");
  });

  it("notes, delivery method and customer-visible timeline", async () => {
    const { number, token } = await submit();
    const o = await orderRow(number);
    await admin.addOrderNote(session, { orderId: o.id, message: "Internal: check sizing chart", customerVisible: false, sendEmail: false });
    await admin.addOrderNote(session, { orderId: o.id, message: "We are confirming availability with the seller.", customerVisible: true, sendEmail: true });
    expect(await code(admin.addOrderNote(session, { orderId: o.id, message: "x", customerVisible: false, sendEmail: true }))).toBe("VALIDATION");
    await admin.setDeliveryMethod(session, { orderId: o.id, deliveryMethod: "pickup" });
    expect((await orderRow(number)).deliveryMethod).toBe("pickup");
    const page = await getOrderPage(number, token);
    const messages = page!.order.events.map((e) => e.message);
    expect(messages).toContain("We are confirming availability with the seller.");
    expect(messages.join("|")).not.toContain("Internal");
    expect(mail.sent.some((m) => m.text.includes("confirming availability"))).toBe(true);
  });
});

// ── Expiry ──────────────────────────────────────────────────────────────────

describe("quote expiry", () => {
  it("cron moves expired quotes to quote_expired; acceptance then fails; re-issue restores it", async () => {
    const { number, token } = await submit();
    const o = await orderRow(number);
    await confirm(number);
    await sql`update orders set quote_expires_at = now() - interval '1 minute' where id = ${o.id}`;

    const before = await getOrderPage(number, token);
    expect(before?.order.quote?.canAccept).toBe(false); // expired by time even before the sweep

    const swept = await expireDueQuotes();
    expect(swept.expired).toBeGreaterThanOrEqual(1);
    expect((await orderRow(number)).status).toBe("quote_expired");
    const events = await db.select().from(schema.orderEvents).where(eq(schema.orderEvents.orderId, o.id));
    expect(events.some((e) => e.toStatus === "quote_expired" && e.actor === "system")).toBe(true);
    const audits = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, o.id));
    expect(audits.map((a) => a.action)).toContain("order.quote_expired");
    expect((await getOrderPage(number, token))?.order.displayLabel).toBe("Quote Expired");

    const accept = await acceptQuote({ orderNumber: number, token, revision: 1 }, { ip: ip() });
    expect(!accept.ok && accept.error.code).toBe("ILLEGAL_TRANSITION");
    expect(await code(saveDraft(number))).toBe("ILLEGAL_TRANSITION");

    // Sweep is idempotent.
    expect((await expireDueQuotes()).expired).toBe(0);

    await admin.transitionOrder(session, { orderId: o.id, action: "reissue_quote", sendEmail: true, allowIncomplete: false });
    const re = await orderRow(number);
    expect(re).toMatchObject({ status: "quote_confirmed", quoteRevision: 2 });
    expect((await getOrderPage(number, token))?.order.quote).toMatchObject({ revision: 2, canAccept: true });
    expect((await acceptQuote({ orderNumber: number, token, revision: 2 }, { ip: ip() })).ok).toBe(true);
  });

  it("a customer accepting past expiry moves the order to quote_expired in the same call", async () => {
    const { number, token } = await submit();
    const o = await orderRow(number);
    await confirm(number);
    await sql`update orders set quote_expires_at = now() - interval '1 second' where id = ${o.id}`;
    const r = await acceptQuote({ orderNumber: number, token, revision: 1 }, { ip: ip() });
    expect(!r.ok && r.error.code).toBe("ILLEGAL_TRANSITION");
    expect((await orderRow(number)).status).toBe("quote_expired");
  });

  it("does not expire quotes that are still valid or already accepted", async () => {
    const { number } = await submit();
    const o = await orderRow(number);
    await confirm(number);
    await admin.recordAcceptance(session, { orderId: o.id, revision: 1, note: "phone" });
    await sql`update orders set quote_expires_at = now() - interval '1 day' where id = ${o.id}`;
    await expireDueQuotes();
    expect((await orderRow(number)).status).toBe("awaiting_payment");
  });
});

// ── Email isolation ─────────────────────────────────────────────────────────

describe("email failures and idempotency", () => {
  it("an adapter failure leaves the order intact and logs a failed email that admin can retry", async () => {
    mail.failNext = true;
    const r = await submitOrderRequest({ lines, contact: contact(), turnstileToken: "t", urgent: false }, { ip: ip() });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const o = await orderRow(r.data.orderNumber);
    expect(o.status).toBe("request_submitted");
    expect(await items(o.number)).toHaveLength(3);
    const [log] = await db.select().from(schema.emailLog).where(eq(schema.emailLog.orderId, o.id));
    expect(log).toMatchObject({ template: "order_request_received", status: "failed" });
    expect(log!.error).toContain("simulated outage");
    expect(mail.sent).toHaveLength(0);
    expect((await getOrderDashboardCounts()).failedEmails).toBeGreaterThanOrEqual(1);
    expect((await listOrders({ emailFailed: "1" })).rows.map((x) => x.number)).toContain(o.number);

    mail.failNext = false;
    const retry = await admin.retryFailedEmail(session, { emailLogId: log!.id });
    expect(retry.status).toBe("sent");
    const rows = await db.select().from(schema.emailLog).where(eq(schema.emailLog.orderId, o.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("sent");
    expect(mail.sent).toHaveLength(1);
    expect(await code(admin.retryFailedEmail(session, { emailLogId: log!.id }))).toBe("CONFLICT");
  });

  it("duplicate sends are skipped by idempotency key; explicit resend sends again under a new key", async () => {
    const { number, token } = await submit();
    const o = await orderRow(number);
    expect(mail.sent).toHaveLength(1);
    expect(await sendOrderEmail({ orderId: o.id, template: "order_request_received", keyPart: "submitted" })).toEqual({ status: "duplicate" });
    expect(mail.sent).toHaveLength(1);
    await admin.resendOrderEmail(session, { orderId: o.id, template: "order_request_received" });
    expect(mail.sent).toHaveLength(2);
    const rows = await db.select().from(schema.emailLog).where(eq(schema.emailLog.orderId, o.id));
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.idempotencyKey)).size).toBe(2);
    // D-D17: a resent email carries the same working private link, decrypted at send time.
    expect(mail.sent[1]!.text).toContain(`/order/${number}?t=${token}`);
    expect(mail.sent[1]!.html).toContain(`/order/${number}?t=${token}`);
    expect(mail.sent[1]!.subject).not.toContain(token);
    // Ciphertext is stored (not the raw token) and is cleared when the link is revoked.
    const [tokRow] = await db.select().from(schema.orderAccessTokens).where(eq(schema.orderAccessTokens.orderId, o.id));
    expect(tokRow!.tokenCiphertext).not.toBeNull();
    expect(tokRow!.tokenCiphertext!.includes(Buffer.from(token))).toBe(false);
    // Legacy rows (no ciphertext) fall back to the generic Track Order wording.
    await db.update(schema.orderAccessTokens).set({ tokenCiphertext: null }).where(eq(schema.orderAccessTokens.id, tokRow!.id));
    await admin.resendOrderEmail(session, { orderId: o.id, template: "order_request_received" });
    expect(mail.sent[2]!.text).not.toMatch(/\?t=/);
    expect(mail.sent[2]!.text).toContain("/track");
    expect(await code(admin.resendOrderEmail(session, { orderId: o.id, template: "payment_received" }))).toBe("ILLEGAL_TRANSITION");
  });

  it("customers without an email are skipped, not failed", async () => {
    const { number } = await submit({ contact: contact({ email: undefined, phone: "416-555-0177", preferredContact: "sms" }) });
    const o = await orderRow(number);
    const [log] = await db.select().from(schema.emailLog).where(eq(schema.emailLog.orderId, o.id));
    expect(log).toMatchObject({ status: "skipped" });
    expect(mail.sent).toHaveLength(0);
  });
});

// ── Track Order lookup ──────────────────────────────────────────────────────

describe("requestTrackingLink", () => {
  it("re-sends the CURRENT link on a match (no rotation), answers identically on a miss, and uses the order's own email", async () => {
    const email = `${PREFIX}-${uniq()}@example.test`;
    const { number, token } = await submit({ contact: contact({ email }) });
    mail.sent.length = 0;

    const miss = await requestTrackingLink({ orderNumber: number, email: `${PREFIX}-nobody@example.test`, turnstileToken: "t" }, { ip: ip() });
    const missNumber = await requestTrackingLink({ orderNumber: number + 99999, email, turnstileToken: "t" }, { ip: ip() });
    expect(miss).toEqual({ ok: true, data: { sent: true } });
    expect(missNumber).toEqual(miss);
    expect(mail.sent).toHaveLength(0);

    const hit = await requestTrackingLink({ orderNumber: number, email: email.toUpperCase().replace("ZZ-ORDERS-TEST", "zz-orders-test"), turnstileToken: "t" }, { ip: ip() });
    expect(hit).toEqual(miss);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]!.subject).toContain(String(number));
    expect(mail.sent[0]!.subject).not.toMatch(/t=/);
    expect(mail.sent[0]!.to).toBe(email);
    // The same working link, not a new token: the original link keeps working.
    expect(/\/order\/\d+\?t=([A-Za-z0-9_-]{43})/.exec(mail.sent[0]!.text)?.[1]).toBe(token);
    expect(await getOrderPage(number, token)).not.toBeNull();
    const o = await orderRow(number);
    expect((await sql`select count(*)::int as n from order_access_tokens where order_id = ${o.id}`)[0]!.n).toBe(1);
  });

  it("caps tracking-link emails at 3 per order per 24 hours, and rotates only when the link cannot be recovered", async () => {
    const email = `${PREFIX}-${uniq()}@example.test`;
    const { number } = await submit({ contact: contact({ email }) });
    mail.sent.length = 0;
    for (let i = 0; i < 5; i++) await requestTrackingLink({ orderNumber: number, email, turnstileToken: "t" }, { ip: ip() });
    expect(mail.sent).toHaveLength(3);

    // Legacy token without ciphertext: a fresh link is issued (and emailed) instead.
    const legacy = await submit({ contact: contact({ email: `${PREFIX}-${uniq()}@example.test` }) });
    const lo = await orderRow(legacy.number);
    await sql`update order_access_tokens set token_ciphertext = null where order_id = ${lo.id}`;
    mail.sent.length = 0;
    const [leg] = await sql`select contact_email from orders where id = ${lo.id}`;
    await requestTrackingLink({ orderNumber: legacy.number, email: leg!.contact_email as string, turnstileToken: "t" }, { ip: ip() });
    expect(mail.sent).toHaveLength(1);
    const fresh = /\?t=([A-Za-z0-9_-]{43})/.exec(mail.sent[0]!.text)?.[1];
    expect(fresh).toBeDefined();
    expect(fresh).not.toBe(legacy.token);
    expect(await getOrderPage(legacy.number, legacy.token)).toBeNull();
    expect(await getOrderPage(legacy.number, fresh!)).not.toBeNull();
  });

  it("validates input and rate limits per IP (10/hour)", async () => {
    const bad = await requestTrackingLink({ orderNumber: "abc", email: "nope", turnstileToken: "" }, { ip: ip() });
    expect(!bad.ok && bad.error.code).toBe("VALIDATION");
    const sameIp = ip();
    const codes: string[] = [];
    for (let i = 0; i < 11; i++) {
      const r = await requestTrackingLink({ orderNumber: 1001, email: "someone@example.test", turnstileToken: "t" }, { ip: sameIp });
      codes.push(r.ok ? "OK" : r.error.code);
    }
    expect(codes.slice(0, 10).every((c) => c === "OK")).toBe(true);
    expect(codes[10]).toBe("RATE_LIMITED");
  });

  it("acceptQuote is rate limited per IP", async () => {
    const sameIp = ip();
    const codes: string[] = [];
    for (let i = 0; i < 31; i++) {
      const r = await acceptQuote({ orderNumber: 1001, token: randomBytes(32).toString("base64url"), revision: 1 }, { ip: sameIp });
      codes.push(r.ok ? "OK" : r.error.code);
    }
    expect(codes.slice(0, 30).every((c) => c === "NOT_FOUND")).toBe(true);
    expect(codes[30]).toBe("RATE_LIMITED");
  });
});

// ── Cron routes ─────────────────────────────────────────────────────────────

describe("cron routes", () => {
  const SECRET = "integration-cron-secret-value";
  const call = async (path: "expire-quotes" | "cleanup", authorization?: string) => {
    const mod = path === "expire-quotes" ? await import("@/app/api/cron/expire-quotes/route") : await import("@/app/api/cron/cleanup/route");
    return mod.GET(new Request(`http://localhost/api/cron/${path}`, { headers: authorization ? { authorization } : {} }));
  };

  it("requires the bearer CRON_SECRET and rejects everything when it is unset", async () => {
    const saved = process.env.CRON_SECRET;
    try {
      delete process.env.CRON_SECRET;
      resetServerEnvCache();
      expect((await call("expire-quotes", `Bearer ${SECRET}`)).status).toBe(401);
      expect((await call("cleanup", "Bearer ")).status).toBe(401);

      process.env.CRON_SECRET = SECRET;
      resetServerEnvCache();
      expect((await call("expire-quotes")).status).toBe(401);
      expect((await call("expire-quotes", "Bearer wrong")).status).toBe(401);
      expect((await call("cleanup", SECRET)).status).toBe(401);
      const ok1 = await call("expire-quotes", `Bearer ${SECRET}`);
      expect(ok1.status).toBe(200);
      expect(await ok1.json()).toMatchObject({ ok: true });
      const ok2 = await call("cleanup", `Bearer ${SECRET}`);
      expect(ok2.status).toBe(200);
      expect(await ok2.json()).toMatchObject({ ok: true });
    } finally {
      if (saved === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = saved;
      resetServerEnvCache();
    }
  });

  it("cleanup removes rate-limit windows older than a day", async () => {
    await sql`insert into rate_limit_hits (bucket, key_hash, window_start, count) values ('zz_cleanup_test', 'old', now() - interval '3 days', 1), ('zz_cleanup_test', 'new', now(), 1)`;
    process.env.CRON_SECRET = SECRET;
    resetServerEnvCache();
    try {
      await call("cleanup", `Bearer ${SECRET}`);
    } finally {
      delete process.env.CRON_SECRET;
      resetServerEnvCache();
    }
    const left = await sql`select key_hash from rate_limit_hits where bucket = 'zz_cleanup_test'`;
    expect(left.map((r) => r.key_hash)).toEqual(["new"]);
    await sql`delete from rate_limit_hits where bucket = 'zz_cleanup_test'`;
  });
});

// ── Admin listing, search and dashboard ─────────────────────────────────────

describe("admin orders list and dashboard", () => {
  it("search by number, name, email and phone; tab and filters; counts are real", async () => {
    const email = `${PREFIX}-${uniq()}@example.test`;
    const { number } = await submit({ contact: contact({ email, firstName: "Zelda", lastName: "Quillfeather", phone: "416-555-0142", preferredContact: "sms" }), urgent: true });
    for (const q of [String(number), `#${number}`, "Quillfeather", "zelda quill", email.slice(0, 20), "555-0142", "5550142"]) {
      const r = await listOrders({ q });
      expect(r.rows.map((x) => x.number), `search ${q}`).toContain(number);
    }
    expect((await listOrders({ q: "no-such-person-xyz" })).rows).toHaveLength(0);
    const urgent = await listOrders({ tab: "request_submitted", urgent: "1" });
    expect(urgent.rows.find((r) => r.number === number)?.urgent).toBe(true);
    expect((await listOrders({ tab: "paid", q: String(number) })).rows).toHaveLength(0);
    // Unknown params fall back to defaults instead of failing.
    expect((await listOrders({ tab: "nonsense", page: "-4", shipping: "zzz" })).query).toMatchObject({ tab: "all", page: 1 });

    const counts = await getOrderDashboardCounts();
    const [direct] = await sql`select count(*)::int as n from orders where status = 'request_submitted'`;
    expect(counts.awaitingQuote).toBe(direct!.n);
    const [dAwait] = await sql`select count(*)::int as n from orders where status = 'awaiting_payment'`;
    expect(counts.awaitingPayment).toBe(dAwait!.n);

    // Expiring-soon filter and dashboard count.
    const o = await orderRow(number);
    await confirm(number);
    await sql`update orders set quote_expires_at = now() + interval '10 hours' where id = ${o.id}`;
    expect((await listOrders({ expiring: "1" })).rows.map((r) => r.number)).toContain(number);
    const [dExp] = await sql`select count(*)::int as n from orders where status = 'quote_confirmed' and quote_expires_at >= now() and quote_expires_at < now() + interval '48 hours'`;
    expect((await getOrderDashboardCounts()).expiring48h).toBe(dExp!.n);
  });
});

describe("admin dashboard order cards (M7 AC2)", () => {
  it("awaiting quote, awaiting payment, expiring 48h, expired, ready and failed emails equal independent counts, each non-zero", async () => {
    // One order per card, driven through the real services.
    const awaitingQuote = await submit();
    const awaitingPayment = await submit();
    await confirm(awaitingPayment.number);
    await admin.recordAcceptance(session, { orderId: (await orderRow(awaitingPayment.number)).id, revision: 1, note: "phone" });

    const expiring = await submit();
    await confirm(expiring.number);
    await sql`update orders set quote_expires_at = now() + interval '5 hours' where number = ${expiring.number}`;

    const lapsedUnswept = await submit(); // lapsed before the sweep below
    await confirm(lapsedUnswept.number);
    await sql`update orders set quote_expires_at = now() - interval '2 hours' where number = ${lapsedUnswept.number}`;

    const swept = await submit(); // swept to quote_expired by the cron
    await confirm(swept.number);
    await sql`update orders set quote_expires_at = now() - interval '3 hours' where number = ${swept.number}`;

    const ready = await submit();
    const readyOrder = await orderRow(ready.number);
    await confirm(ready.number);
    await admin.recordAcceptance(session, { orderId: readyOrder.id, revision: 1, note: "phone" });
    const total = (await orderRow(ready.number)).quotedTotalCents!;
    await admin.recordPayment(session, { orderId: readyOrder.id, amount: (total / 100).toFixed(2), method: "etransfer", sendEmail: false });
    await sql`update order_items set fulfillment_status = 'arrived' where order_id = ${readyOrder.id} and fulfillment_status = 'queued'`;
    await admin.transitionOrder(session, { orderId: readyOrder.id, action: "mark_ready", sendEmail: false, allowIncomplete: false });

    mail.failNext = true;
    await submit(); // its confirmation email fails and is logged as failed
    mail.failNext = false;

    await expireDueQuotes();
    expect((await orderRow(swept.number)).status).toBe("quote_expired");
    expect((await orderRow(lapsedUnswept.number)).status).toBe("quote_expired"); // the sweep took both

    // Lapsed after the sweep: still `quote_confirmed` but past expiry, counted as expired by time (status-or-time branch).
    const lapsedLate = await submit();
    await confirm(lapsedLate.number);
    await sql`update orders set quote_expires_at = now() - interval '1 hour' where number = ${lapsedLate.number}`;

    // Independent expectation: dump the rows and count in JS (no shared SQL with the service).
    const rows = await sql<{ status: string; quote_expires_at: Date | null; db_now: Date }[]>`select status, quote_expires_at, now() as db_now from orders`;
    const nowMs = rows[0]!.db_now.getTime();
    const in48h = nowMs + 48 * 3600_000;
    const expected = {
      awaitingQuote: rows.filter((r) => r.status === "request_submitted").length,
      awaitingPayment: rows.filter((r) => r.status === "awaiting_payment").length,
      expiring48h: rows.filter((r) => r.status === "quote_confirmed" && r.quote_expires_at && r.quote_expires_at.getTime() >= nowMs && r.quote_expires_at.getTime() < in48h).length,
      expired: rows.filter((r) => r.status === "quote_expired" || (r.status === "quote_confirmed" && r.quote_expires_at && r.quote_expires_at.getTime() < nowMs)).length,
      ready: rows.filter((r) => r.status === "ready").length,
    };
    const failedEmails = (await sql`select count(*)::int as n from email_log where status::text = 'failed'`)[0]!.n as number;

    const c = await getOrderDashboardCounts();
    expect(c).toMatchObject({ ...expected, failedEmails });
    // Every card is non-zero in this scenario (guards against comparing 0 to 0).
    for (const [k, v] of Object.entries({ ...expected, failedEmails })) expect(v, k).toBeGreaterThan(0);
    expect(awaitingQuote.number).toBeGreaterThan(0);
  });
});

// ── Authorization of the service layer ──────────────────────────────────────

describe("admin service authorization", () => {
  it("every admin order mutation rejects a session that is not an active admin", async () => {
    const stranger: AdminSession = { adminId: randomUUID(), authUserId: randomUUID(), email: "nobody@example.test", displayName: null };
    const { number } = await submit();
    const o = await orderRow(number);
    const it0 = (await items(number))[0]!;
    const bad: (() => Promise<unknown>)[] = [
      () => admin.updateQuote(stranger, { orderId: o.id, expectedRevision: 0, lines: [], shippingClass: "standard", logistics: "1.00", adjustments: [] }),
      () => admin.confirmQuote(stranger, { orderId: o.id, expectedRevision: 0, sendEmail: false }),
      () => admin.recordAcceptance(stranger, { orderId: o.id, revision: 1, note: "x" }),
      () => admin.recordPayment(stranger, { orderId: o.id, amount: "1.00", method: "cash", sendEmail: false }),
      () => admin.addOrderNote(stranger, { orderId: o.id, message: "x", customerVisible: false, sendEmail: false }),
      () => admin.cancelOrder(stranger, { orderId: o.id, reason: "x", sendEmail: false }),
      () => admin.cancelItem(stranger, { orderItemId: it0.id, reason: "x", refundAmount: null }),
      () => admin.transitionOrder(stranger, { orderId: o.id, action: "mark_ready", sendEmail: false, allowIncomplete: false }),
      () => admin.tokenAction(stranger, { orderId: o.id, action: "revoke", sendEmail: false }),
      () => admin.setDeliveryMethod(stranger, { orderId: o.id, deliveryMethod: "pickup" }),
      () => admin.resendOrderEmail(stranger, { orderId: o.id, template: "order_request_received" }),
    ];
    for (const run of bad) expect(await code(run())).toBe("UNAUTHORIZED");
    expect((await orderRow(number)).status).toBe("request_submitted");
    expect((await sql`select count(*)::int as n from order_access_tokens where order_id = ${o.id} and revoked_at is null`)[0]!.n).toBe(1);
  });

  it("validates admin inputs with the contract schemas", async () => {
    const { number } = await submit();
    const o = await orderRow(number);
    expect(await code(admin.recordPayment(session, { orderId: o.id, amount: "-5", method: "cash", sendEmail: false }))).toBe("VALIDATION");
    expect(await code(admin.recordPayment(session, { orderId: "not-a-uuid", amount: "5", method: "cash", sendEmail: false }))).toBe("VALIDATION");
    expect(await code(admin.cancelOrder(session, { orderId: o.id, reason: "", sendEmail: false }))).toBe("VALIDATION");
    expect(await code(saveDraft(number, { adjustments: [{ kind: "fee", amount: "-9999.00", reason: "huge discount", customerVisible: true }] }))).toBe("VALIDATION");
    expect(await code(saveDraft(number, { adjustments: [{ kind: "fee", amount: "5.00", reason: "hidden", customerVisible: false }] }))).toBe("VALIDATION");
    expect(await code(saveDraft(number, { shippingClass: "priority", priorityRouteCost: "20.00", priorityMultiplier: "3.0" }))).toBe("VALIDATION");
    expect(await code(admin.confirmQuote(session, { orderId: randomUUID(), expectedRevision: 0, sendEmail: false }))).toBe("NOT_FOUND");
  });

  it("priority logistics keeps the engine reference in the audit trail", async () => {
    const { number } = await submit();
    const o = await orderRow(number);
    await saveDraft(number, { shippingClass: "priority", priorityRouteCost: "40.00", priorityMultiplier: "1.15", logistics: "46.00" });
    expect((await orderRow(number)).shippingClass).toBe("priority");
    const [ev] = (await db.select().from(schema.orderEvents).where(eq(schema.orderEvents.orderId, o.id))).filter((e) => e.message === "Quote draft saved.");
    expect((ev!.data as { logisticsReference: { priorityChargeCents: number; overridden: boolean } }).logisticsReference).toMatchObject({ priorityChargeCents: 4600, overridden: false });
  });
});
