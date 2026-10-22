import "server-only";
import { serverEnv } from "../env";
import { createConsoleSender } from "./console";
import { createResendSender } from "./resend";
import type { EmailSender } from "./types";

export type { EmailMessage, EmailSendResult, EmailSender } from "./types";

let instance: EmailSender | undefined;

/** Resend when RESEND_API_KEY and EMAIL_FROM are set, otherwise a console sender that logs no bodies. */
export function getEmailSender(): EmailSender {
  if (instance) return instance;
  const env = serverEnv();
  instance =
    env.RESEND_API_KEY && env.EMAIL_FROM
      ? createResendSender({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM, replyTo: env.EMAIL_REPLY_TO })
      : createConsoleSender();
  return instance;
}
