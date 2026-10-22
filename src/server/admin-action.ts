import "server-only";
import { randomUUID } from "node:crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import type { AdminSession } from "@/contracts/admin";
import { DomainError, fail, ok, type ActionResult } from "@/contracts/results";
import { requireAdmin } from "@/lib/auth/admin";
import { logger } from "@/lib/logger";
import { InputError } from "./services/common";

type Options = { tags?: string[]; paths?: string[] };

/** Maps a thrown error to an ActionResult without leaking internals. */
export function toActionError(e: unknown): ActionResult<never> {
  if (e instanceof DomainError) return fail(e.code, e.message);
  if (e instanceof InputError) return fail("VALIDATION", e.message, e.fieldErrors);
  const reference = randomUUID().slice(0, 8);
  logger.error("admin action failed", { reference, name: e instanceof Error ? e.name : "unknown", message: e instanceof Error ? e.message : String(e) });
  return { ok: false, error: { code: "INTERNAL", message: "Something went wrong. Please try again.", reference } };
}

/**
 * Wrapper for every admin Server Action: requireAdmin() first, then the work, then cache invalidation.
 * Business rules and input parsing live in the services; this only handles auth, error mapping and revalidation.
 */
export async function runAdminAction<T>(work: (admin: AdminSession) => Promise<T>, options: Options = {}): Promise<ActionResult<T>> {
  let admin: AdminSession;
  try {
    admin = await requireAdmin();
  } catch (e) {
    return toActionError(e);
  }
  try {
    const data = await work(admin);
    for (const tag of options.tags ?? []) revalidateTag(tag, { expire: 0 });
    for (const path of options.paths ?? []) revalidatePath(path);
    return ok(data);
  } catch (e) {
    return toActionError(e);
  }
}
