// Client-side mirror of ContactInput (src/contracts/inputs.ts) for instant feedback only.
// The server re-validates everything; keep messages in sync with the contract.

export type PreferredContact = "sms" | "whatsapp" | "email";

export type ContactValues = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  preferredContact: PreferredContact;
  instagram: string;
};

export type ContactErrors = Partial<Record<keyof ContactValues, string>>;

const PHONE = /^\+?[\d\s().-]{7,20}$/;
// Deliberately loose; the server applies the authoritative email check.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_MAX = 80;
// Letters, marks, spaces, apostrophes, dots and hyphens (mirrors ContactInput).
const NAME_CHARS = /^[\p{L}\p{M}' .-]+$/u;
// A dot must be followed by a space (blocks domain-like text such as "www.example.com"; allows "J. R.").
const DOT_NEEDS_SPACE = /\.(?=\S)/u;
const validName = (n: string) => NAME_CHARS.test(n) && !DOT_NEEDS_SPACE.test(n);

export function validateContact(v: ContactValues): ContactErrors {
  const e: ContactErrors = {};
  const first = v.firstName.trim();
  const last = v.lastName.trim();
  const email = v.email.trim();
  const phone = v.phone.trim();
  if (!first) e.firstName = "Enter your first name.";
  else if (first.length > NAME_MAX) e.firstName = `Use ${NAME_MAX} characters or fewer.`;
  else if (!validName(first)) e.firstName = "Use letters only.";
  if (!last) e.lastName = "Enter your last name.";
  else if (last.length > NAME_MAX) e.lastName = `Use ${NAME_MAX} characters or fewer.`;
  else if (!validName(last)) e.lastName = "Use letters only.";
  if (email && (email.length > 254 || !EMAIL.test(email))) e.email = "Enter a valid email address.";
  if (phone && !PHONE.test(phone)) e.phone = "Enter a valid phone number.";
  if (!email && !phone) e.email = "Provide an email or a phone number.";
  if (v.preferredContact === "email" && !email) e.email = "Email is required for email contact.";
  if (v.preferredContact !== "email" && !phone) e.phone = "Phone is required for SMS/WhatsApp.";
  if (v.instagram.trim().length > 60) e.instagram = "Use 60 characters or fewer.";
  return e;
}

/** Contact payload for the server: blank optional fields are omitted (the schema rejects empty strings). */
export function contactPayload(v: ContactValues) {
  const email = v.email.trim();
  const phone = v.phone.trim();
  const instagram = v.instagram.trim();
  return {
    firstName: v.firstName.trim(),
    lastName: v.lastName.trim(),
    preferredContact: v.preferredContact,
    ...(email ? { email } : {}),
    ...(phone ? { phone } : {}),
    ...(instagram ? { instagram } : {}),
  };
}

/** Maps server fieldErrors (keys like "contact.email" or "email") onto form fields. */
export function mapFieldErrors(fieldErrors: Record<string, string[]> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [path, messages] of Object.entries(fieldErrors ?? {})) {
    const key = path.split(".").pop() ?? path;
    if (messages[0] && !out[key]) out[key] = messages[0];
  }
  return out;
}
