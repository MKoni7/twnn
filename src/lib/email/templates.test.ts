import { describe, expect, it } from "vitest";
import { customRequestReceived, escapeHtml, formatCad, haulShipped, orderReady, orderRequestReceived, paymentReceived, quoteConfirmed, reviewRequest, statusUpdate, trackingLink } from "./templates";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-aBcDe";
const base = { orderNumber: 1042, firstName: "Ana", trackingUrl: `https://shop.example.test/order/1042?t=${TOKEN}`, linkHasToken: true };
const lines = [{ name: "Linen shirt", detail: "Standard · M · White", quantity: 2, lineTotalCents: 7000 }];

const all = [
  orderRequestReceived({ ...base, lines, subtotalCents: 7000, logisticsCents: 1000, totalCents: 8000 }),
  quoteConfirmed({ ...base, revision: 1, lines, subtotalCents: 7000, logisticsCents: 1000, adjustments: [{ reason: "Duty", amountCents: 500 }], totalCents: 8500, expiresOn: "Oct 29, 2026" }),
  quoteConfirmed({ ...base, revision: 2, lines, subtotalCents: 7000, logisticsCents: 1000, adjustments: [], totalCents: 8000, expiresOn: null }),
  paymentReceived({ ...base, amountCents: 8500 }),
  trackingLink(base),
  statusUpdate({ ...base, heading: "Order cancelled", message: "Your order was cancelled." }),
  orderReady({ ...base, pickupDeliveryNote: "We will contact you to arrange pickup." }),
  haulShipped({ ...base, trackingNumber: "EMS123456789CN", carrierTrackingUrl: "https://carrier.example.test/track/EMS123456789CN", progress: "2 of 3 items are in international transit." }),
  haulShipped({ ...base, trackingNumber: null, carrierTrackingUrl: null, progress: "Your items are in international transit." }),
  reviewRequest(base),
];

describe("email templates", () => {
  it.each(all.map((t, i) => [i, t] as const))("template %i: no token in the subject, token only in body links, text alternative present", (_i, t) => {
    expect(t.subject).not.toContain(TOKEN);
    expect(t.subject).not.toMatch(/t=/);
    expect(t.subject).toContain("1042");
    expect(t.text.length).toBeGreaterThan(20);
    expect(t.text).toContain(TOKEN);
    expect(t.html).toContain(`href="${base.trackingUrl}"`);
    expect(t.html).not.toMatch(/<img/i);
  });

  it("falls back to the generic track page text when there is no token", () => {
    const t = trackingLink({ ...base, trackingUrl: "https://shop.example.test/track", linkHasToken: false });
    expect(t.text).toContain("original confirmation email");
    expect(t.text).not.toContain("t=");
  });

  it("escapes customer-controlled text in HTML but not in the plain text", () => {
    const t = statusUpdate({ ...base, heading: "Note", message: "<script>alert(1)</script> & more" });
    expect(t.html).not.toContain("<script>");
    expect(t.html).toContain("&lt;script&gt;");
    expect(t.text).toContain("<script>alert(1)</script>");
  });

  it("never emits a javascript: or non-http link", () => {
    const t = trackingLink({ ...base, trackingUrl: "javascript:alert(1)" });
    expect(t.html).not.toContain("javascript:");
  });

  it("quote email lists revision, adjustments and expiry; revisions get an 'updated' subject", () => {
    const first = all[1]!;
    const revised = all[2]!;
    expect(first.text).toContain("Duty: $5.00 CAD");
    expect(first.text).toContain("Oct 29, 2026");
    expect(first.subject).toBe("Your quote for order #1042 is ready");
    expect(revised.subject).toBe("Updated quote for order #1042");
  });

  it("contains no supplier, margin or acquisition-cost vocabulary", () => {
    for (const t of all) expect(`${t.subject}\n${t.text}`).not.toMatch(/supplier|margin|profit|acquisition|cny|yuan|\bsource\b/i);
  });

  it("haul shipped shows the tracking number when known and a note when not", () => {
    const withTracking = all[7]!;
    const without = all[8]!;
    expect(withTracking.text).toContain("Tracking number: EMS123456789CN");
    expect(withTracking.text).toContain("https://carrier.example.test/track/EMS123456789CN");
    expect(without.text).toContain("will be added");
    expect(without.text).not.toContain("Tracking number:");
  });

  it("formats money in CAD with sign handling", () => {
    expect(formatCad(1250)).toBe("$12.50 CAD");
    expect(formatCad(-500)).toBe("-$5.00 CAD");
    expect(escapeHtml(`a"b'c<d>&`)).toBe("a&quot;b&#39;c&lt;d&gt;&amp;");
  });
});

describe("custom request received", () => {
  it("shows the reference, escapes the item name and carries no link or token", () => {
    const t = customRequestReceived({ firstName: "Ana", reference: "R-7K2M9Q", itemName: "<b>Jacket</b>", contactChannel: "email" });
    expect(t.subject).toContain("R-7K2M9Q");
    expect(t.text).toContain("R-7K2M9Q");
    expect(t.html).not.toContain("<b>Jacket</b>");
    expect(t.html).toContain("&lt;b&gt;Jacket&lt;/b&gt;");
    expect(t.html + t.text).not.toMatch(/\?t=|href=/);
  });
});
