"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { AdminLoginInput } from "@/contracts/inputs";
import { DomainError, fail, type ActionResult } from "@/contracts/results";
import { db } from "@/db/client";
import { auditLogs } from "@/db/schema";
import { authorizeAdminUser } from "@/lib/auth/admin";
import { hashIp, sha256Hex } from "@/lib/crypto";
import { logger } from "@/lib/logger";
import { ipRateKey, RATE_LIMITS, rateLimit } from "@/lib/rate-limit";
import { getClientIp, UNKNOWN_IP } from "@/lib/request";
import { createSupabaseServerClient } from "@/lib/supabase/server";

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

  // Application throttles (every call counts as a hit): per client IP (or the strict shared bucket when
  // no trustworthy IP exists), per account, and global. The CAPTCHA itself is verified by Supabase Auth
  // (tokens are single use), so the app does not call Turnstile for login.
  const ipBucket = ip === UNKNOWN_IP ? RATE_LIMITS.adminLoginUnknownIp : RATE_LIMITS.adminLogin;
  const accountKey = sha256Hex(input.email.trim().toLowerCase());
  const limits = [
    await rateLimit({ ...ipBucket, key: ipRateKey(ip) }),
    await rateLimit({ ...RATE_LIMITS.adminLoginAccount, key: accountKey }),
    await rateLimit({ ...RATE_LIMITS.adminLoginGlobal, key: "global" }),
  ];
  if (limits.some((l) => !l.allowed)) return fail("RATE_LIMITED", "Too many attempts. Please try again later.");

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: input.email,
    password: input.password,
    options: { captchaToken: input.turnstileToken },
  });
  if (error?.code === "captcha_failed") return fail("TURNSTILE_FAILED", "Verification failed. Please try again.");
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
