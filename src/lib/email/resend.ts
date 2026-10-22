import "server-only";
import { Resend } from "resend";
import type { EmailSender } from "./types";

export function createResendSender(config: { apiKey: string; from: string; replyTo?: string }): EmailSender {
  const resend = new Resend(config.apiKey);
  return {
    async send(m) {
      const { data, error } = await resend.emails.send(
        { from: config.from, to: m.to, subject: m.subject, html: m.html, text: m.text, ...(config.replyTo ? { replyTo: config.replyTo } : {}) },
        { idempotencyKey: m.idempotencyKey },
      );
      // Provider error text can echo addresses; surface only its name.
      if (error) throw new Error(`Email provider error: ${error.name}`);
      return { status: "sent", providerId: data?.id ?? null };
    },
  };
}
