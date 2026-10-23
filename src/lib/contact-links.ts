import { BRAND_NAME } from "./client/brand";

// Manual contact links for the admin (D-24): prefilled mailto:/sms:/wa.me with templated text.
// Nothing is sent automatically; the owner taps the link and sends from their own app. The text never
// contains a tracking token (only hashes are stored) or any internal figure.

export type ContactTemplateInput = {
  firstName: string;
  orderNumber: number;
  status: string;
  /** Customer-facing total in cents (quoted when confirmed, else estimate). */
  totalCents: number;
};

const money = (cents: number) => `$${(cents / 100).toFixed(2)} CAD`;

/** Plain-text message body for the order's current stage. */
export function contactMessage(i: ContactTemplateInput): string {
  const hi = `Hi ${i.firstName}, it's ${BRAND_NAME} about your order #${i.orderNumber}.`;
  switch (i.status) {
    case "request_submitted":
      return `${hi} We're reviewing your request and will send your confirmed quote shortly. Reply here if you have any questions.`;
    case "quote_confirmed":
      return `${hi} Your quote is ready (total ${money(i.totalCents)}). Open the private link in your confirmation email to review and accept it, or reply here with any questions.`;
    case "awaiting_payment":
      return `${hi} Thanks for accepting the quote. The total due is ${money(i.totalCents)}. Please send an Interac e-Transfer and include order #${i.orderNumber} in the message.`;
    case "quote_expired":
      return `${hi} Your quote has expired. Would you like us to prepare a fresh one?`;
    case "paid":
      return `${hi} We received your payment. Thank you! We'll keep your order page updated as it moves along.`;
    case "ready":
      return `${hi} Your order is ready. When would suit you for pickup or delivery?`;
    default:
      return `${hi} Just checking in with an update.`;
  }
}

export type ContactLinks = { mailto: string | null; sms: string | null; whatsapp: string | null };

/** `phoneE164` must already be normalized (+14165550199); anything else yields no sms/WhatsApp link. */
export function buildContactLinks(c: { email: string | null; phoneE164: string | null }, i: ContactTemplateInput): ContactLinks {
  const body = contactMessage(i);
  const subject = `Your order #${i.orderNumber}`;
  const phone = c.phoneE164 && /^\+[1-9]\d{7,14}$/.test(c.phoneE164) ? c.phoneE164 : null;
  return {
    mailto: c.email ? `mailto:${encodeURIComponent(c.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}` : null,
    sms: phone ? `sms:${phone}?body=${encodeURIComponent(body)}` : null,
    whatsapp: phone ? `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(body)}` : null,
  };
}

export type CustomRequestContactInput = { firstName: string; reference: string; itemName: string; status: string };

/** Plain-text message for a custom item request; mentions the public reference only. */
export function customRequestMessage(i: CustomRequestContactInput): string {
  const hi = `Hi ${i.firstName}, it's ${BRAND_NAME} about your item request ${i.reference} (${i.itemName}).`;
  switch (i.status) {
    case "need_more_info":
      return `${hi} Could you send a few more details, such as a photo, size or link, so we can find the right option?`;
    case "found_option":
      return `${hi} We found an option for you. Reply here and we'll share the details and price.`;
    case "cannot_source":
      return `${hi} Unfortunately we couldn't source this one. Thank you for asking, and let us know if there's anything else you'd like.`;
    default:
      return `${hi} Just checking in with an update.`;
  }
}

export function buildCustomRequestContactLinks(c: { email: string | null; phoneE164: string | null }, i: CustomRequestContactInput): ContactLinks {
  const body = customRequestMessage(i);
  const subject = `Your item request ${i.reference}`;
  const phone = c.phoneE164 && /^\+[1-9]\d{7,14}$/.test(c.phoneE164) ? c.phoneE164 : null;
  return {
    mailto: c.email ? `mailto:${encodeURIComponent(c.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}` : null,
    sms: phone ? `sms:${phone}?body=${encodeURIComponent(body)}` : null,
    whatsapp: phone ? `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(body)}` : null,
  };
}
