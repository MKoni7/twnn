import "server-only";
import { eq } from "drizzle-orm";
import { DomainError } from "@/contracts/results";
import type { AdminSession } from "@/contracts/admin";
import { db } from "@/db/client";
import { admins } from "@/db/schema";
import { createSupabaseServerClient } from "../supabase/server";

const UNAUTHORIZED_MESSAGE = "Authentication required.";

/**
 * Maps a validated Supabase auth user id to an active admin. Throws UNAUTHORIZED when the id is null,
 * has no `admins` row, or the admin is inactive.
 */
export async function authorizeAdminUser(userId: string | null): Promise<AdminSession> {
  if (!userId) throw new DomainError("UNAUTHORIZED", UNAUTHORIZED_MESSAGE);
  const [row] = await db
    .select({ id: admins.id, authUserId: admins.authUserId, email: admins.email, displayName: admins.displayName, active: admins.active })
    .from(admins)
    .where(eq(admins.authUserId, userId))
    .limit(1);
  if (!row || !row.active) throw new DomainError("UNAUTHORIZED", UNAUTHORIZED_MESSAGE);
  return { adminId: row.id, authUserId: row.authUserId, email: row.email, displayName: row.displayName };
}

/**
 * First call of every admin Server Action, Route Handler and page loader. Validates the session with the
 * Supabase Auth server (`getUser()`, not a cookie decode) and then requires an active admins row.
 */
export async function requireAdmin(): Promise<AdminSession> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  return authorizeAdminUser(error ? null : (data.user?.id ?? null));
}

/** Like requireAdmin() but returns null instead of throwing UNAUTHORIZED. */
export async function getAdminSession(): Promise<AdminSession | null> {
  try {
    return await requireAdmin();
  } catch (e) {
    if (e instanceof DomainError && e.code === "UNAUTHORIZED") return null;
    throw e;
  }
}
