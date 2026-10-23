import "server-only";
import { randomUUID } from "node:crypto";
import { DomainError, fail, type ActionResult } from "@/contracts/results";
import { logger } from "@/lib/logger";
import { InputError } from "./common";

/** Maps thrown errors to ActionResult for public actions; unexpected errors are logged (no input echoed) with a reference. */
export async function guardPublic<T>(name: string, work: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof InputError) return fail("VALIDATION", e.message, e.fieldErrors);
    if (e instanceof DomainError) return fail(e.code, e.message);
    const reference = randomUUID().slice(0, 8);
    logger.error("public action failed", { action: name, reference, name: e instanceof Error ? e.name : "unknown", message: e instanceof Error ? e.message : String(e) });
    return { ok: false, error: { code: "INTERNAL", message: "Something went wrong. Please try again.", reference } };
  }
}
