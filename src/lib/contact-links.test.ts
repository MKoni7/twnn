import { describe, expect, it } from "vitest";
import { buildContactLinks, contactMessage } from "./contact-links";

const input = { firstName: "Ana", orderNumber: 1042, status: "quote_confirmed", totalCents: 8500 };

describe("contact links (D-24)", () => {
  it("builds prefilled mailto, sms and wa.me links", () => {
    const l = buildContactLinks({ email: "ana+x@example.com", phoneE164: "+14165550199" }, input);
    expect(l.mailto).toMatch(/^mailto:ana%2Bx%40example\.com\?subject=Your%20order%20%231042&body=/);
    expect(l.sms).toMatch(/^sms:\+14165550199\?body=Hi%20Ana/);
    expect(l.whatsapp).toMatch(/^https:\/\/wa\.me\/14165550199\?text=Hi%20Ana/);
  });

  it("omits channels without data and rejects non-E.164 numbers", () => {
    expect(buildContactLinks({ email: null, phoneE164: null }, input)).toEqual({ mailto: null, sms: null, whatsapp: null });
    expect(buildContactLinks({ email: null, phoneE164: "4165550199" }, input).sms).toBeNull();
    expect(buildContactLinks({ email: null, phoneE164: "+1416555019x" }, input).whatsapp).toBeNull();
  });

  it("templates text per status without tokens or links", () => {
    for (const status of ["request_submitted", "quote_confirmed", "awaiting_payment", "quote_expired", "paid", "ready", "completed"]) {
      const text = contactMessage({ ...input, status });
      expect(text).toContain("#1042");
      expect(text).not.toMatch(/https?:|t=/);
    }
    expect(contactMessage(input)).toContain("$85.00 CAD");
  });
});
