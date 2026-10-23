import "server-only";
import { randomInt } from "node:crypto";
import { eq } from "drizzle-orm";
import { CustomRequestInput } from "@/contracts/inputs";
import type { PublicCustomRequestActions } from "@/contracts/public-actions";
import { fail, ok } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { hashIp, sha256Hex } from "@/lib/crypto";
import { getEmailSender } from "@/lib/email";
import { customRequestReceived } from "@/lib/email/templates";
import { logger } from "@/lib/logger";
import { normalizePhoneE164 } from "@/lib/normalize";
import { RATE_LIMITS, rateLimitByIp } from "@/lib/rate-limit";
import { verifyTurnstile } from "@/lib/turnstile";
import { InputError, parseInput } from "./common";
import { writeSystemAudit } from "./order-log";
import { guardPublic } from "./public-guard";
import { phoneError, resolveCustomer } from "./customer-match";
import { takePendingUploads } from "./uploads";

// Public custom item requests (docs/ORDER_LIFECYCLE.md §11, SECURITY §6–7). Images arrive first through
// POST /api/uploads/request-image (private bucket, pending upload, 1 h) and are attached here.

/** No 0/O/1/I/L/U: references are read out over the phone and typed back. */
const REFERENCE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
export const REFERENCE_PATTERN = /^R-[ABCDEFGHJKMNPQRSTVWXYZ23456789]{6}$/;

export function generateRequestReference(): string {
  let out = "R-";
  for (let i = 0; i < 6; i++) out += REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)];
  return out;
}

const CHANNEL_WORDS = { email: "email", sms: "text message", whatsapp: "WhatsApp" } as const;

/** custom_request_received after commit (D-28): never throws; every attempt is logged in email_log. */
async function sendReceivedEmail(requestId: string, reference: string, itemName: string): Promise<void> {
  try {
    // D-D18: the contact details submitted with this request, not the shared customer record.
    const [c] = await db.select().from(schema.customRequests).where(eq(schema.customRequests.id, requestId));
    const to = c?.contactEmail ?? null;
    const key = `custom_request_received:${requestId}:received`;
    const [log] = await db
      .insert(schema.emailLog)
      .values({ template: "custom_request_received", customRequestId: requestId, toEmailHash: to ? sha256Hex(to.trim().toLowerCase()) : "none", idempotencyKey: key, status: to ? "queued" : "skipped", error: to ? null : "No email address on file." })
      .onConflictDoNothing()
      .returning({ id: schema.emailLog.id });
    if (!log || !to || !c) return;
    const content = customRequestReceived({ firstName: c.contactFirstName ?? "there", reference, itemName, contactChannel: CHANNEL_WORDS[c.contactPreferred as keyof typeof CHANNEL_WORDS] ?? "email" });
    try {
      const result = await getEmailSender().send({ to, subject: content.subject, html: content.html, text: content.text, idempotencyKey: key, template: "custom_request_received" });
      await db.update(schema.emailLog).set({ status: result.status === "sent" ? "sent" : "skipped", resendId: result.providerId, error: null }).where(eq(schema.emailLog.id, log.id));
    } catch (e) {
      const message = e instanceof Error ? e.message.slice(0, 200) : "send failed";
      await db.update(schema.emailLog).set({ status: "failed", error: message }).where(eq(schema.emailLog.id, log.id));
      logger.error("custom request email failed", { requestId, error: message });
    }
  } catch (e) {
    logger.error("custom request email could not be prepared", { requestId, error: e instanceof Error ? e.message : "unknown" });
  }
}

export const submitCustomRequest: PublicCustomRequestActions["submitCustomRequest"] = (input, ctx) =>
  guardPublic("submitCustomRequest", async () => {
    const parsed = parseInput(CustomRequestInput, input);
    if (parsed.contact.phone && !normalizePhoneE164(parsed.contact.phone)) throw phoneError();
    // Rate limit first so failed attempts are throttled without calling the Turnstile verify API.
    const limit = await rateLimitByIp(RATE_LIMITS.customRequest, RATE_LIMITS.customRequestUnknownIp, ctx.ip);
    if (!limit.allowed) return fail("RATE_LIMITED", "Too many requests. Please try again later.");
    if (!(await verifyTurnstile(parsed.turnstileToken, ctx.ip ?? undefined))) return fail("TURNSTILE_FAILED", "We couldn't verify you're human. Please try again.");

    if (parsed.categoryId) {
      const [cat] = await db.select({ id: schema.categories.id }).from(schema.categories).where(eq(schema.categories.id, parsed.categoryId));
      if (!cat) throw new InputError("Please correct the highlighted fields.", { categoryId: ["Choose a category from the list."] });
    }
    const ipHash = ctx.ip ? hashIp(ctx.ip) : null;

    const created = await db.transaction(async (tx) => {
      const { id: customerId, snapshot, differences } = await resolveCustomer(tx, parsed.contact);
      const uploads = await takePendingUploads(tx, parsed.imageUploadIds, "request");

      let request: { id: string; reference: string } | undefined;
      for (let attempt = 0; attempt < 8 && !request; attempt++) {
        [request] = await tx
          .insert(schema.customRequests)
          .values({
            reference: generateRequestReference(),
            customerId,
            ...snapshot,
            itemName: parsed.itemName,
            link: parsed.link ?? null,
            categoryId: parsed.categoryId ?? null,
            size: parsed.size ?? null,
            colour: parsed.colour ?? null,
            qualityPreference: parsed.qualityPreference ?? null,
            budgetBucket: parsed.budgetBucket,
            notes: parsed.notes ?? null,
            status: "new",
          })
          .onConflictDoNothing({ target: schema.customRequests.reference })
          .returning({ id: schema.customRequests.id, reference: schema.customRequests.reference });
      }
      if (!request) throw new Error("Could not allocate a request reference.");

      if (uploads.length) {
        await tx.insert(schema.customRequestImages).values(
          uploads.map((u) => ({ customRequestId: request!.id, storageKey: u.storageKey, mime: "image/webp", bytes: u.bytes ?? 0, width: u.width, height: u.height })),
        );
      }
      await writeSystemAudit(tx, {
        action: "custom_request.submitted",
        entityType: "custom_request",
        entityId: request.id,
        after: { reference: request.reference, images: uploads.length, contactDiffers: differences, budgetBucket: parsed.budgetBucket, hasLink: Boolean(parsed.link) },
        ipHash,
      });
      return request;
    });

    await sendReceivedEmail(created.id, created.reference, parsed.itemName);
    return ok({ reference: created.reference });
  });
