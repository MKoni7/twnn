// Contact normalization for customer matching (D-26). Pure and dependency-free so it can be unit-tested
// and imported from anywhere.

/** lower(trim(email)); the matching key stored in customers.email_normalized. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Normalizes a typed phone number to E.164, or returns null when it cannot be done unambiguously.
 * - "+" or "00" prefix: international; 8-15 digits, first digit 1-9 (ITU E.164 limits).
 * - Otherwise North American (NANP): 10 digits, or 11 digits with a leading 1; area code and exchange
 *   must start with 2-9. Anything else (e.g. a 7-digit local number) is rejected rather than guessed.
 */
export function normalizePhoneE164(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^\+?[\d\s().-]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits === "") return null;

  if (trimmed.startsWith("+") || digits.startsWith("00")) {
    const national = trimmed.startsWith("+") ? digits : digits.slice(2);
    return /^[1-9]\d{7,14}$/.test(national) ? `+${national}` : null;
  }
  const nanp = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(nanp)) return null;
  return `+1${nanp}`;
}
