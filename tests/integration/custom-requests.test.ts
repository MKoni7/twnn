import "../support/load-env";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminSession } from "@/contracts/admin";
import { LIMITS } from "@/contracts/inputs";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { IMAGE_WIDTHS } from "@/lib/client/images";
import { getStorage } from "@/lib/storage";
import { InputError } from "@/server/services/common";
import { submitCustomRequest } from "@/server/services/custom-requests-public";
import { convertCustomRequest, getCustomRequest, getCustomRequestDashboardCounts, listCustomRequests, REQUEST_TRANSITIONS, updateCustomRequest } from "@/server/services/custom-requests-admin";
import { purgeExpiredUploads } from "@/server/services/uploads";
import { testSql, type TestSql } from "../support/db";
import { adminSession, testIp, uniq } from "../support/order-flow";

// ── Controllable email adapter, request scope and admin session ─────────────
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
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
const auth = vi.hoisted(() => ({ allow: true, userId: null as string | null }));
vi.mock("@/lib/auth/admin", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/admin")>();
  const { DomainError: DE } = await import("@/contracts/results");
  return {
    ...actual,
    requireAdmin: async () => {
      if (!auth.allow) throw new DE("UNAUTHORIZED", "Authentication required.");
      return actual.authorizeAdminUser(auth.userId);
    },
  };
});

import { POST as uploadRequestImage } from "@/app/api/uploads/request-image/route";
import { GET as getPrivateFile } from "@/app/api/files/private/[...key]/route";

let sql: TestSql;
let session: AdminSession;
const PREFIX = "zz-crm-req";
const PHONE_PREFIX = "+1613555";
let categoryId: string;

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

// ── image fixtures ──────────────────────────────────────────────────────────
const raw = (w: number, h: number, bg = "#c44") => sharp({ create: { width: w, height: h, channels: 3, background: bg } });
const jpegWithExif = () => raw(640, 480).withExif({ IFD0: { ImageDescription: "private-location-note", Copyright: "secret-owner" } }).jpeg().toBuffer();
const png = (w = 320, h = 240) => raw(w, h, "#48c").png().toBuffer();
const webp = () => raw(300, 300, "#4c8").webp().toBuffer();

async function upload(bytes: Uint8Array, opts: { ip?: string; type?: string; name?: string } = {}) {
  const form = new FormData();
  form.append("file", new Blob([bytes as BlobPart], { type: opts.type ?? "image/jpeg" }), opts.name ?? "photo.jpg");
  const res = await uploadRequestImage(new Request("http://localhost/api/uploads/request-image", { method: "POST", body: form, headers: { "x-real-ip": opts.ip ?? testIp() } }));
  return { status: res.status, body: (await res.json()) as { ok: boolean; uploadId?: string; error?: { code: string; message: string } } };
}

async function uploadOk(bytes: Uint8Array, ip?: string): Promise<string> {
  const r = await upload(bytes, { ip });
  if (!r.body.ok) throw new Error(`upload failed: ${JSON.stringify(r)}`);
  return r.body.uploadId!;
}

const contact = (over: Record<string, unknown> = {}) => ({
  firstName: "Rita",
  lastName: "Requester",
  email: `${PREFIX}-${uniq()}@example.test`,
  preferredContact: "email",
  ...over,
});

function request(over: Record<string, unknown> = {}) {
  return { contact: contact(), itemName: "Wool overcoat", link: "https://example.com/coat", categoryId, size: "M", colour: "Camel", qualityPreference: "Good stitching", budgetBucket: "100_150", notes: "Want it before winter", imageUploadIds: [], turnstileToken: "t", ...over };
}

async function submit(over: Record<string, unknown> = {}, ip = testIp()) {
  const r = await submitCustomRequest(request(over), { ip });
  if (!r.ok) throw new Error(`submit failed: ${r.error.code} ${r.error.message}`);
  const [row] = await db.select().from(schema.customRequests).where(eq(schema.customRequests.reference, r.data.reference));
  return { reference: r.data.reference, row: row! };
}

beforeAll(async () => {
  sql = testSql();
  session = await adminSession();
  auth.userId = session.authUserId;
  const [cat] = await db.select().from(schema.categories).where(eq(schema.categories.active, true)).limit(1);
  categoryId = cat!.id;
});

beforeEach(() => {
  mail.failNext = false;
  mail.sent.length = 0;
  auth.allow = true;
});

afterAll(async () => {
  const reqIds = (await sql`select r.id from custom_requests r join customers c on c.id = r.customer_id where c.email like ${PREFIX + "-%"} or c.phone_e164 like ${PHONE_PREFIX + "%"}`).map((r) => r.id as string);
  if (reqIds.length) {
    const imgs = await sql`select storage_key from custom_request_images where custom_request_id = any(${reqIds})`;
    const storage = getStorage();
    for (const i of imgs) for (const w of IMAGE_WIDTHS) await storage.delete("private", `${i.storage_key}/${w}.webp`).catch(() => {});
    await sql`delete from email_log where custom_request_id = any(${reqIds})`;
    await sql`delete from custom_request_images where custom_request_id = any(${reqIds})`;
    const products = await sql`select converted_product_id as id from custom_requests where id = any(${reqIds}) and converted_product_id is not null`;
    await sql`delete from custom_requests where id = any(${reqIds})`;
    if (products.length) await sql`delete from products where id = any(${products.map((p) => p.id as string)})`;
  }
  await sql`delete from customers where email like ${PREFIX + "-%"} or phone_e164 like ${PHONE_PREFIX + "%"}`;
  await sql`delete from pending_uploads where kind = 'request' and consumed_at is null`;
  await sql.end();
});

// ── POST /api/uploads/request-image ─────────────────────────────────────────

describe("request image upload route", () => {
  it("accepts JPEG, PNG and WebP, answers with the UploadResponse shape and records a private pending upload", async () => {
    for (const [bytes, type] of [[await jpegWithExif(), "image/jpeg"], [await png(), "image/png"], [await webp(), "image/webp"]] as const) {
      const r = await upload(bytes, { type });
      expect(r.status).toBe(201);
      expect(r.body.ok).toBe(true);
      const [p] = await db.select().from(schema.pendingUploads).where(eq(schema.pendingUploads.id, r.body.uploadId!));
      expect(p).toMatchObject({ kind: "request", consumedAt: null });
      expect(p!.storageKey).toMatch(/^request\/[0-9a-f-]{36}$/);
      expect(p!.expiresAt.getTime() - Date.now()).toBeGreaterThan(50 * 60_000);
      expect(p!.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(60 * 60_000);
      // Private bucket only; the public bucket must not hold it.
      const storage = getStorage();
      expect(await storage.get("private", `${p!.storageKey}/800.webp`)).not.toBeNull();
      expect(await storage.get("public", `${p!.storageKey}/800.webp`)).toBeNull();
    }
  });

  it("strips EXIF and other metadata from the stored files", async () => {
    const src = await jpegWithExif();
    expect((await sharp(src).metadata()).exif).toBeDefined();
    const id = await uploadOk(src);
    const [p] = await db.select().from(schema.pendingUploads).where(eq(schema.pendingUploads.id, id));
    for (const w of IMAGE_WIDTHS) {
      const stored = await getStorage().get("private", `${p!.storageKey}/${w}.webp`);
      expect(stored).not.toBeNull();
      const meta = await sharp(stored!).metadata();
      expect(meta.format).toBe("webp");
      expect(meta.exif).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(meta.iptc).toBeUndefined();
      expect(stored!.includes(Buffer.from("private-location-note"))).toBe(false);
      expect(stored!.includes(Buffer.from("secret-owner"))).toBe(false);
    }
  });

  it("rejects wrong magic bytes regardless of the declared type or file name", async () => {
    const cases: [string, Uint8Array][] = [
      ["pdf", Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj")],
      ["gif", Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;", "binary")],
      ["html", Buffer.from("<!doctype html><script>alert(1)</script>")],
      ["svg", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
      ["exe", Buffer.from("MZ\x90\x00\x03\x00\x00\x00", "binary")],
    ];
    for (const [name, bytes] of cases) {
      const r = await upload(bytes, { type: "image/jpeg", name: `${name}.jpg` });
      expect(r.status, name).toBe(415);
      expect(r.body).toMatchObject({ ok: false, error: { code: "UNSUPPORTED_TYPE" } });
    }
    expect((await upload(Buffer.alloc(0))).status).toBe(400);
  });

  it("rejects oversized files, both by file size and by the streaming body cap", async () => {
    const before = (await sql`select count(*)::int as n from pending_uploads where kind = 'request'`)[0]!.n;
    const png4 = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(LIMITS.imageBytesMax)]);
    const slightlyOver = await upload(png4, { type: "image/png" });
    expect(slightlyOver.status).toBe(413);
    expect(slightlyOver.body).toMatchObject({ ok: false, error: { code: "TOO_LARGE" } });

    const huge = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(LIMITS.imageBytesMax * 3)]);
    const way = await upload(huge);
    expect(way.status).toBe(413);
    expect(way.body.error?.code).toBe("TOO_LARGE");
    expect((await sql`select count(*)::int as n from pending_uploads where kind = 'request'`)[0]!.n).toBe(before);
  });

  it("rejects bodies that never finish the declared limit via Content-Length without reading them", async () => {
    const res = await uploadRequestImage(
      new Request("http://localhost/api/uploads/request-image", {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=x", "content-length": String(LIMITS.imageBytesMax * 5), "x-real-ip": testIp() },
        body: "--x--",
      }),
    );
    expect(res.status).toBe(413);
  });

  it("rejects images with too many pixels (decompression bomb) and corrupt images", async () => {
    const bomb = await raw(7000, 7000).png({ compressionLevel: 9 }).toBuffer();
    expect(bomb.length).toBeLessThan(LIMITS.imageBytesMax);
    const r = await upload(bomb, { type: "image/png" });
    expect(r.status).toBe(422);
    expect(r.body.error?.code).toBe("TOO_MANY_PIXELS");

    const truncated = (await png(800, 800)).subarray(0, 300);
    const t = await upload(truncated, { type: "image/png" });
    expect(t.status).toBe(422);
    expect(t.body.error?.code).toBe("CORRUPT");
  });

  it("polyglots: appended zip/HTML payloads do not survive re-encoding; a fake JPEG header over HTML is rejected", async () => {
    const zip = Buffer.concat([Buffer.from("PK\x03\x04", "binary"), Buffer.from("payload.txt"), Buffer.from("<script>alert(document.cookie)</script>"), Buffer.alloc(64, 0x41), Buffer.from("PK\x05\x06", "binary"), Buffer.alloc(18)]);
    const polyglot = Buffer.concat([await jpegWithExif(), zip]);
    const r = await upload(polyglot);
    // Either the decoder tolerates trailing bytes (and the clean re-encode is stored) or it rejects the file.
    if (r.status === 201) {
      const [p] = await db.select().from(schema.pendingUploads).where(eq(schema.pendingUploads.id, r.body.uploadId!));
      for (const w of IMAGE_WIDTHS) {
        const stored = (await getStorage().get("private", `${p!.storageKey}/${w}.webp`))!;
        expect(stored.subarray(0, 4).toString()).toBe("RIFF");
        expect(stored.includes(Buffer.from("PK\x03\x04", "binary"))).toBe(false);
        expect(stored.includes(Buffer.from("<script"))).toBe(false);
        expect(stored.includes(Buffer.from("payload.txt"))).toBe(false);
      }
    } else {
      expect([415, 422]).toContain(r.status);
    }

    const fake = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("<html><script>alert(1)</script></html>")]);
    const f = await upload(fake);
    expect(f.status).toBe(422);
    expect(f.body.error?.code).toBe("CORRUPT");
  });

  it("requires the file field and a multipart body", async () => {
    const form = new FormData();
    form.append("note", "no file");
    const none = await uploadRequestImage(new Request("http://localhost/api/uploads/request-image", { method: "POST", body: form, headers: { "x-real-ip": testIp() } }));
    expect(none.status).toBe(400);
    expect(await none.json()).toMatchObject({ ok: false, error: { code: "INVALID" } });
    const notMultipart = await uploadRequestImage(new Request("http://localhost/api/uploads/request-image", { method: "POST", body: "hello", headers: { "content-type": "text/plain", "x-real-ip": testIp() } }));
    expect(notMultipart.status).toBe(400);
  });

  it("is rate limited per IP (30 per hour) and always answers with the UploadResponse JSON", async () => {
    const ip = testIp();
    const tiny = await png(40, 40);
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) statuses.push((await upload(tiny, { ip, type: "image/png" })).status);
    expect(statuses.slice(0, 30).every((s) => s === 201)).toBe(true);
    expect(statuses[30]).toBe(429);
    const last = await upload(tiny, { ip, type: "image/png" });
    expect(last.body).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" } });
  });
});

// ── submitCustomRequest ─────────────────────────────────────────────────────

describe("submitCustomRequest", () => {
  it("creates a request with up to 6 images, a short reference, an audit entry and a received email", async () => {
    const ip = testIp();
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push(await uploadOk(i % 2 ? await png() : await jpegWithExif(), ip));
    const email = `${PREFIX}-${uniq()}@example.test`;
    const { reference, row } = await submit({ contact: contact({ email }), imageUploadIds: ids });

    expect(reference).toMatch(/^R-[A-HJ-KM-NP-TV-Z2-9]{6}$/);
    expect(row).toMatchObject({ itemName: "Wool overcoat", status: "new", budgetBucket: "100_150", link: "https://example.com/coat", categoryId });
    const imgs = await db.select().from(schema.customRequestImages).where(eq(schema.customRequestImages.customRequestId, row.id));
    expect(imgs).toHaveLength(6);
    for (const i of imgs) {
      expect(i).toMatchObject({ mime: "image/webp" });
      expect(i.bytes).toBeGreaterThan(0);
      expect(i.width).toBeGreaterThan(0);
      const stored = await getStorage().get("private", `${i.storageKey}/1600.webp`);
      expect(stored).not.toBeNull();
      expect(stored!.length).toBe(i.bytes);
      const meta = await sharp(stored!).metadata();
      expect(meta.exif).toBeUndefined();
    }
    // Uploads are single-use.
    const consumed = await db.select().from(schema.pendingUploads).where(inArray(schema.pendingUploads.id, ids));
    expect(consumed.every((p) => p.consumedAt !== null)).toBe(true);

    const [audit] = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, row.id));
    expect(audit).toMatchObject({ action: "custom_request.submitted", adminId: null });
    expect(audit!.ipHash).toMatch(/^[0-9a-f]{64}$/);

    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]!.to).toBe(email);
    expect(mail.sent[0]!.subject).toContain(reference);
    expect(mail.sent[0]!.html + mail.sent[0]!.text).not.toContain("Wool overcoat"); // D-D22
    expect(mail.sent[0]!.text).not.toMatch(/\?t=/);
    const [log] = await db.select().from(schema.emailLog).where(eq(schema.emailLog.customRequestId, row.id));
    expect(log).toMatchObject({ template: "custom_request_received", status: "sent" });
    expect(log!.idempotencyKey).toBe(`custom_request_received:${row.id}:received`);
  });

  it("rejects more than 6 images, bad input and missing Turnstile; nothing is stored", async () => {
    const before = (await sql`select count(*)::int as n from custom_requests`)[0]!.n;
    const ids = Array.from({ length: 7 }, () => randomUUID());
    const tooMany = await submitCustomRequest(request({ imageUploadIds: ids }), { ip: testIp() });
    expect(!tooMany.ok && tooMany.error.code).toBe("VALIDATION");

    for (const bad of [
      { itemName: "" },
      { link: "http://insecure.example.com" },
      { budgetBucket: "cheap" },
      { turnstileToken: "" },
      { contact: contact({ preferredContact: "sms" }) }, // sms needs a phone
      { contact: contact({ phone: "12" }) },
      { extra: "field" },
      { contact: contact({ email: undefined, phone: undefined }) },
    ]) {
      const r = await submitCustomRequest(request(bad), { ip: testIp() });
      expect(r.ok, JSON.stringify(bad)).toBe(false);
    }
    expect((await sql`select count(*)::int as n from custom_requests`)[0]!.n).toBe(before);
    expect(mail.sent).toHaveLength(0);
  });

  it("only consumes request uploads that are fresh, unused and of the right kind", async () => {
    const ip = testIp();
    const good = await uploadOk(await png(), ip);
    const used = await uploadOk(await png(), ip);
    await submit({ imageUploadIds: [used] });
    const expired = await uploadOk(await png(), ip);
    await sql`update pending_uploads set expires_at = now() - interval '1 minute' where id = ${expired}`;
    const reviewKind = await uploadOk(await png(), ip);
    await sql`update pending_uploads set kind = 'review' where id = ${reviewKind}`;
    const productKind = randomUUID();
    await sql`insert into pending_uploads (id, storage_key, kind, width, height, expires_at) values (${productKind}, ${"product/" + randomUUID()}, 'product', 10, 10, now() + interval '1 hour')`;

    for (const id of [used, expired, reviewKind, productKind, randomUUID()]) {
      const r = await submitCustomRequest(request({ imageUploadIds: [good, id] }), { ip: testIp() });
      expect(!r.ok && r.error.code, id).toBe("NOT_FOUND");
    }
    // A failed submission leaves the good upload usable (the whole transaction rolled back).
    const [stillGood] = await db.select().from(schema.pendingUploads).where(eq(schema.pendingUploads.id, good));
    expect(stillGood!.consumedAt).toBeNull();
    const ok = await submitCustomRequest(request({ imageUploadIds: [good, good] }), { ip: testIp() });
    expect(ok.ok).toBe(true);
    await sql`delete from pending_uploads where id = ${productKind}`;
    await sql`delete from pending_uploads where id = any(${[reviewKind, expired]})`;
  });

  it("a failed email never undoes the request and is logged for retry", async () => {
    mail.failNext = true;
    const { row } = await submit();
    const [log] = await db.select().from(schema.emailLog).where(eq(schema.emailLog.customRequestId, row.id));
    expect(log).toMatchObject({ status: "failed" });
    expect(log!.error).toContain("simulated outage");
    expect(row.status).toBe("new");
  });

  it("customers without an email get no email; the log says skipped", async () => {
    const { row } = await submit({ contact: contact({ email: undefined, phone: "613-555-0101", preferredContact: "whatsapp" }) });
    const [log] = await db.select().from(schema.emailLog).where(eq(schema.emailLog.customRequestId, row.id));
    expect(log).toMatchObject({ status: "skipped" });
    expect(mail.sent).toHaveLength(0);
  });

  it("matches customers by normalized email, then E.164 phone, else creates one (D-26)", async () => {
    const e1 = `${PREFIX}-${uniq()}@example.test`;
    const a = await submit({ contact: contact({ email: e1, phone: "613-555-0111", preferredContact: "email" }) });
    const b = await submit({ contact: contact({ email: `  ${e1.toUpperCase()} `.trim(), firstName: "Rita", lastName: "Again" }) });
    expect(b.row.customerId).toBe(a.row.customerId);
    const c = await submit({ contact: contact({ email: `${PREFIX}-${uniq()}@example.test`, phone: "(613) 555-0111" }) });
    expect(c.row.customerId).toBe(a.row.customerId);
    const d = await submit({ contact: contact({ email: `${PREFIX}-${uniq()}@example.test`, phone: "613-555-0112" }) });
    expect(d.row.customerId).not.toBe(a.row.customerId);
    const [cust] = await db.select().from(schema.customers).where(eq(schema.customers.id, a.row.customerId));
    expect(cust).toMatchObject({ emailNormalized: e1, phoneE164: "+16135550111" });
    expect((await sql`select count(*)::int as n from customers where email_normalized = ${e1}`)[0]!.n).toBe(1);
  });

  it("is rate limited per IP (5 per hour)", async () => {
    const ip = testIp();
    const codes: string[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await submitCustomRequest(request(), { ip });
      codes.push(r.ok ? "OK" : r.error.code);
    }
    expect(codes).toEqual(["OK", "OK", "OK", "OK", "OK", "RATE_LIMITED"]);
  });

  it("purges expired unattached uploads together with their private files", async () => {
    const id = await uploadOk(await png());
    const [p] = await db.select().from(schema.pendingUploads).where(eq(schema.pendingUploads.id, id));
    await sql`update pending_uploads set expires_at = now() - interval '1 minute' where id = ${id}`;
    expect(await purgeExpiredUploads()).toBeGreaterThanOrEqual(1);
    expect(await getStorage().get("private", `${p!.storageKey}/800.webp`)).toBeNull();
    expect((await db.select().from(schema.pendingUploads).where(eq(schema.pendingUploads.id, id))).length).toBe(0);
  });
});

// ── Admin: list, detail, status, convert ────────────────────────────────────

describe("custom request admin workflow", () => {
  it("lists by status and search, shows the request with contact links and private images", async () => {
    const ids = [await uploadOk(await png()), await uploadOk(await png())];
    const email = `${PREFIX}-${uniq()}@example.test`;
    const { row, reference } = await submit({ contact: contact({ email, phone: "613-555-0120", preferredContact: "whatsapp" }), imageUploadIds: ids });

    const byRef = await listCustomRequests({ q: reference });
    expect(byRef.rows.map((r) => r.reference)).toEqual([reference]);
    expect(byRef.rows[0]!.imageCount).toBe(2);
    expect((await listCustomRequests({ status: "new", q: reference })).total).toBe(1);
    expect((await listCustomRequests({ status: "closed", q: reference })).total).toBe(0);
    expect((await listCustomRequests({ status: "nonsense", q: reference })).total).toBe(1); // unknown filter falls back to all

    const detail = (await getCustomRequest(row.id))!;
    expect(detail.images).toHaveLength(2);
    expect(detail.customer.email).toBe(email);
    expect(detail.categoryName).not.toBeNull();
    expect(detail.contactLinks.mailto).toContain(encodeURIComponent(email));
    expect(detail.contactLinks.sms).toContain("sms:+16135550120");
    expect(detail.contactLinks.whatsapp).toContain("https://wa.me/16135550120");

    // D-D22: links come only from the submitted snapshot, never from the (later-changed) customer record.
    const other = `${PREFIX}-${uniq()}@example.test`;
    await db.update(schema.customers).set({ email: other, emailNormalized: other, phoneE164: `+1613555${String(Date.now()).slice(-4)}` }).where(eq(schema.customers.id, detail.customer.id));
    await db.update(schema.customRequests).set({ contactPhoneE164: null }).where(eq(schema.customRequests.id, row.id));
    const after = (await getCustomRequest(row.id))!;
    expect(after.contactLinks.mailto).toContain(encodeURIComponent(email));
    expect(after.contactLinks.mailto).not.toContain(encodeURIComponent(other));
    expect(after.contactLinks.sms).toBeNull();
    expect(after.contactLinks.whatsapp).toBeNull();
    expect(await getCustomRequest("not-a-uuid")).toBeNull();
    expect(await getCustomRequest(randomUUID())).toBeNull();
  });

  it("changes status along the lifecycle with audit entries; illegal moves and converted are rejected", async () => {
    const { row } = await submit();
    expect(await code(updateCustomRequest(session, { id: row.id, status: "accepted" }))).toBe("ILLEGAL_TRANSITION");
    expect(await code(updateCustomRequest(session, { id: row.id, status: "converted" }))).toBe("ILLEGAL_TRANSITION");
    expect(await code(updateCustomRequest(session, { id: row.id, status: "bogus" }))).toBe("VALIDATION");
    expect(await code(updateCustomRequest(session, { id: randomUUID(), status: "reviewing" }))).toBe("NOT_FOUND");

    await updateCustomRequest(session, { id: row.id, status: "reviewing", adminNotes: "Checking Yupoo" });
    await updateCustomRequest(session, { id: row.id, status: "need_more_info", adminNotes: "Asked for photo" });
    await updateCustomRequest(session, { id: row.id, status: "reviewing", adminNotes: "Got it" });
    await updateCustomRequest(session, { id: row.id, status: "found_option" });
    // Notes-only change keeps the status.
    await updateCustomRequest(session, { id: row.id, status: "found_option", adminNotes: "Sent options" });
    const [after] = await db.select().from(schema.customRequests).where(eq(schema.customRequests.id, row.id));
    expect(after).toMatchObject({ status: "found_option", adminNotes: "Sent options" });
    const audits = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, row.id));
    expect(audits.filter((a) => a.action === "custom_request.status")).toHaveLength(4);
    expect(audits.filter((a) => a.action === "custom_request.notes")).toHaveLength(1);
    expect(audits.every((a) => a.adminId === session.adminId || a.action === "custom_request.submitted")).toBe(true);

    await updateCustomRequest(session, { id: row.id, status: "cannot_source" });
    expect(await code(updateCustomRequest(session, { id: row.id, status: "accepted" }))).toBe("ILLEGAL_TRANSITION");
    await updateCustomRequest(session, { id: row.id, status: "reviewing" }); // reopened
    // Every state's table only targets real statuses.
    for (const targets of Object.values(REQUEST_TRANSITIONS)) expect(targets.every((t) => t in REQUEST_TRANSITIONS)).toBe(true);
  });

  it("converts to a draft product prefilled from the request, links it, and cannot convert twice", async () => {
    const { row } = await submit({ itemName: "Cashmere scarf" });
    await updateCustomRequest(session, { id: row.id, status: "reviewing" });
    const { productId } = await convertCustomRequest(session, { id: row.id });
    const [product] = await db.select().from(schema.products).where(eq(schema.products.id, productId));
    expect(product).toMatchObject({ name: "Cashmere scarf", status: "draft", categoryId, description: "" });
    expect(product!.slug).toMatch(/^cashmere-scarf-[0-9a-f]{6}$/);
    const [internal] = await db.select().from(schema.productInternal).where(eq(schema.productInternal.productId, productId));
    expect(internal!.notes).toContain(row.reference);
    expect(internal!.notes).toContain("Want it before winter");
    expect(await db.select().from(schema.productQualityTiers).where(eq(schema.productQualityTiers.productId, productId))).toHaveLength(1);
    const [converted] = await db.select().from(schema.customRequests).where(eq(schema.customRequests.id, row.id));
    expect(converted).toMatchObject({ status: "converted", convertedProductId: productId });
    expect((await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.entityId, row.id))).some((a) => a.action === "custom_request.converted")).toBe(true);
    // The draft is not public.
    expect(product!.status).not.toBe("active");
    expect(await code(convertCustomRequest(session, { id: row.id }))).toBe("CONFLICT");
  });

  it("convert needs a category and refuses closed requests", async () => {
    const { row } = await submit({ categoryId: undefined });
    expect(await code(convertCustomRequest(session, { id: row.id }))).toBe("VALIDATION");
    const { productId } = await convertCustomRequest(session, { id: row.id, categoryId });
    expect(productId).toBeTruthy();
    const other = await submit();
    await updateCustomRequest(session, { id: other.row.id, status: "closed" });
    expect(await code(convertCustomRequest(session, { id: other.row.id }))).toBe("ILLEGAL_TRANSITION");
  });

  it("dashboard counts equal direct SQL counts", async () => {
    const a = await submit();
    const b = await submit();
    await updateCustomRequest(session, { id: b.row.id, status: "need_more_info" });
    const c = await getCustomRequestDashboardCounts();
    const [n] = await sql`select count(*) filter (where status = 'new')::int as new_count, count(*) filter (where status = 'need_more_info')::int as nmi from custom_requests`;
    expect(c).toEqual({ newCount: n!.new_count, needMoreInfo: n!.nmi });
    expect(c.newCount).toBeGreaterThanOrEqual(1);
    expect(c.needMoreInfo).toBeGreaterThanOrEqual(1);
    expect(a.row.status).toBe("new");
  });

  it("every admin service rejects a session that is not an active admin", async () => {
    const stranger: AdminSession = { adminId: randomUUID(), authUserId: randomUUID(), email: "nobody@example.test", displayName: null };
    const { row } = await submit();
    expect(await code(updateCustomRequest(stranger, { id: row.id, status: "reviewing" }))).toBe("UNAUTHORIZED");
    expect(await code(convertCustomRequest(stranger, { id: row.id }))).toBe("UNAUTHORIZED");
    expect((await db.select().from(schema.customRequests).where(eq(schema.customRequests.id, row.id)))[0]!.status).toBe("new");
  });
});

// ── GET /api/files/private/[...key] ─────────────────────────────────────────

describe("private file route", () => {
  const get = (key: string) => getPrivateFile(new Request(`http://localhost/api/files/private/${key}`), { params: Promise.resolve({ key: key.split("/") }) });

  it("serves private photos to admins only, with no-store, and refuses anything but customer-upload keys", async () => {
    const id = await uploadOk(await png());
    const [p] = await db.select().from(schema.pendingUploads).where(eq(schema.pendingUploads.id, id));
    const key = `${p!.storageKey}/400.webp`;

    auth.allow = false;
    const anon = await get(key);
    expect(anon.status).toBe(401);
    expect(anon.headers.get("content-type") ?? "").not.toContain("image");

    auth.allow = true;
    const ok = await get(key);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/webp");
    expect(ok.headers.get("cache-control")).toContain("no-store");
    expect((await sharp(Buffer.from(await ok.arrayBuffer())).metadata()).format).toBe("webp");

    for (const bad of [`product/${randomUUID()}/400.webp`, `request/${randomUUID()}/500.webp`, `request/../../etc/passwd`, `request/${randomUUID()}/400.webp/extra`, "request/not-a-uuid/400.webp"]) {
      expect((await get(bad)).status, bad).toBe(404);
    }
    expect((await get(`request/${randomUUID()}/400.webp`)).status).toBe(404); // valid shape, no such file
  });
});
