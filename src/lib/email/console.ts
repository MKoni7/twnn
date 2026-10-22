import "server-only";
import { sha256Hex } from "../crypto";
import { logger } from "../logger";
import type { EmailSender } from "./types";

/** Development sender: logs template and a recipient hash only, never subjects or bodies (they may carry tokens). */
export function createConsoleSender(): EmailSender {
  return {
    async send(m) {
      logger.info("email (console sender, not delivered)", {
        template: m.template ?? "unknown",
        toHash: sha256Hex(m.to.trim().toLowerCase()).slice(0, 16),
        idempotencyKey: m.idempotencyKey,
      });
      return { status: "skipped", providerId: null };
    },
  };
}
