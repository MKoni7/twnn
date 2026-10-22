import "server-only";

export type EmailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Prevents duplicate sends on retry; also the unique key in email_log. */
  idempotencyKey: string;
  /** Optional template name, used only for logging. */
  template?: string;
};

export type EmailSendResult = { status: "sent" | "skipped"; providerId: string | null };

export interface EmailSender {
  /** Throws on provider failure; callers record the failure in email_log after commit. */
  send(message: EmailMessage): Promise<EmailSendResult>;
}
