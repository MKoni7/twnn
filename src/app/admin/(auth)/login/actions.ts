"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { AdminLoginInput } from "@/contracts/inputs";
import { DomainError, fail, type ActionResult } from "@/contracts/results";
import { db } from "@/db/client";
import { auditLogs } from "@/db/schema";
import { authorizeAdminUser } from "@/lib/auth/admin";
import { hashIp } from "@/lib/crypto";
import { logger } from "@/lib/logger";
import { RATE_LIMITS, rateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/request";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { verifyTurnstile } from "@/lib/turnstile";

const GENERIC = "Invalid email or password.";

const field = (fd: FormData, name: string) => {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
};

/** Login Server Action. One generic message for every credential/authorization failure (no user enumeration). */
export async function loginAction(_prev: ActionResult<null> | null, formData: FormData): Promise<ActionResult<null>> {
  const parsed = AdminLoginInput.safeParse({
    email: field(formData, "email").trim(),
    password: field(formData, "password"),
    turnstileToken: field(formData, "turnstileToken"),
    next: field(formData, "next") || undefined,
  });
  if (!parsed.success) return fail("VALIDATION", GENERIC);
  const input = parsed.data;

  const ip = getClientIp(await headers());
  const ipHash = hashIp(ip);

  const limit = await rateLimit({ ...RATE_LIMITS.adminLogin, key: ipHash });
  if (!limit.allowed) return fail("RATE_LIMITED", "Too many attempts. Please try again later.");

  if (!(await verifyTurnstile(input.turnstileToken, ip))) {
    return fail("TURNSTILE_FAILED", "Verification failed. Please try again.");
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email: input.email, password: input.password });
  if (error || !data.user) {
    await supabase.auth.signOut();
    logger.warn("admin login rejected", { reason: "credentials" });
    return fail("UNAUTHORIZED", GENERIC);
  }

  let adminId: string;
  try {
    adminId = (await authorizeAdminUser(data.user.id)).adminId;
  } catch (e) {
    await supabase.auth.signOut();
    if (!(e instanceof DomainError)) throw e;
    logger.warn("admin login rejected", { reason: "not_admin" });
    return fail("UNAUTHORIZED", GENERIC);
  }

  await db.insert(auditLogs).values({ adminId, action: "admin.login", entityType: "admin", entityId: adminId, ipHash });
  redirect(input.next ?? "/admin");
}
