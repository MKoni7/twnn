import "server-only";
import { eq } from "drizzle-orm";
import type { ContactInput } from "@/contracts/inputs";
import { schema } from "@/db/client";
import { normalizeEmail, normalizePhoneE164 } from "@/lib/normalize";
import { InputError } from "./common";
import type { Executor } from "./pricing";

// Customer matching for public submissions (D-26 as refined by D-D18). A submission links to an existing
// customer by normalized email, then E.164 phone, else creates one. It NEVER changes an existing customer's
// email, phone, preferred contact, Instagram or name: the submitted details are stored on the order / request
// itself (contact snapshot) and differences are surfaced to the admin, who merges or edits manually.

export type ContactSnapshot = {
  contactFirstName: string;
  contactLastName: string;
  contactEmail: string | null;
  contactEmailNormalized: string | null;
  contactPhone: string | null;
  contactPhoneE164: string | null;
  contactPreferred: string;
  contactInstagram: string | null;
};

export const phoneError = () =>
  new InputError("Please correct the highlighted fields.", { "contact.phone": ["Enter a full phone number with area code, or start with + and the country code."] });

/** The details exactly as submitted, normalized for lookups. Throws a field error for an unusable phone. */
export function contactSnapshot(contact: ContactInput): ContactSnapshot {
  const phoneE164 = contact.phone ? normalizePhoneE164(contact.phone) : null;
  if (contact.phone && !phoneE164) throw phoneError();
  return {
    contactFirstName: contact.firstName,
    contactLastName: contact.lastName,
    contactEmail: contact.email?.trim() ?? null,
    contactEmailNormalized: contact.email ? normalizeEmail(contact.email) : null,
    contactPhone: contact.phone?.trim() ?? null,
    contactPhoneE164: phoneE164,
    contactPreferred: contact.preferredContact,
    contactInstagram: contact.instagram ?? null,
  };
}

/** Field names where the submitted contact differs from the customer record (names compared case-insensitively). */
export function contactDifferences(snap: ContactSnapshot, c: typeof schema.customers.$inferSelect): string[] {
  const out: string[] = [];
  const ci = (v: string | null) => (v ?? "").trim().toLowerCase();
  if (ci(snap.contactFirstName) !== ci(c.firstName) || ci(snap.contactLastName) !== ci(c.lastName)) out.push("name");
  if ((snap.contactEmailNormalized ?? "") !== (c.emailNormalized ?? "")) out.push("email");
  if ((snap.contactPhoneE164 ?? "") !== (c.phoneE164 ?? "")) out.push("phone");
  if (snap.contactPreferred !== c.preferredContact) out.push("preferred contact");
  if (ci(snap.contactInstagram) !== ci(c.instagram)) out.push("instagram");
  return out;
}

/** Same comparison for an order / request row's snapshot against the live customer record (admin banner). */
export function snapshotDifferences(
  row: { contactFirstName: string | null; contactLastName: string | null; contactEmailNormalized: string | null; contactPhoneE164: string | null; contactPreferred: string | null; contactInstagram: string | null },
  c: typeof schema.customers.$inferSelect,
): string[] {
  if (row.contactFirstName === null) return [];
  return contactDifferences(
    {
      contactFirstName: row.contactFirstName,
      contactLastName: row.contactLastName ?? "",
      contactEmail: null,
      contactEmailNormalized: row.contactEmailNormalized,
      contactPhone: null,
      contactPhoneE164: row.contactPhoneE164,
      contactPreferred: row.contactPreferred ?? c.preferredContact,
      contactInstagram: row.contactInstagram,
    },
    c,
  );
}

/** Finds the matching customer (following admin merges) or creates one from the submission. */
export async function resolveCustomer(ex: Executor, contact: ContactInput): Promise<{ id: string; snapshot: ContactSnapshot; differences: string[] }> {
  const snapshot = contactSnapshot(contact);
  const c = schema.customers;

  const find = async () => {
    let row = snapshot.contactEmailNormalized ? (await ex.select().from(c).where(eq(c.emailNormalized, snapshot.contactEmailNormalized)).limit(1))[0] : undefined;
    if (!row && snapshot.contactPhoneE164) row = (await ex.select().from(c).where(eq(c.phoneE164, snapshot.contactPhoneE164)).limit(1))[0];
    for (let hops = 0; row?.mergedIntoId && hops < 5; hops++) {
      row = (await ex.select().from(c).where(eq(c.id, row.mergedIntoId)).limit(1))[0];
    }
    return row;
  };

  const existing = await find();
  if (existing) return { id: existing.id, snapshot, differences: contactDifferences(snapshot, existing) };

  const [created] = await ex
    .insert(c)
    .values({
      firstName: snapshot.contactFirstName,
      lastName: snapshot.contactLastName,
      email: snapshot.contactEmail,
      emailNormalized: snapshot.contactEmailNormalized,
      phone: snapshot.contactPhone,
      phoneE164: snapshot.contactPhoneE164,
      preferredContact: snapshot.contactPreferred,
      instagram: snapshot.contactInstagram,
    })
    .onConflictDoNothing()
    .returning({ id: c.id });
  if (created) return { id: created.id, snapshot, differences: [] };
  // A concurrent request created the same customer between our lookup and insert.
  const raced = await find();
  if (!raced) throw new Error("Customer upsert failed.");
  return { id: raced.id, snapshot, differences: contactDifferences(snapshot, raced) };
}
