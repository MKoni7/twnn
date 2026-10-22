import { randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireEnv } from "./load-env";

const opts = { auth: { persistSession: false, autoRefreshToken: false } } as const;

export const anonClient = (): SupabaseClient =>
  createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_ANON_KEY"), opts);

export const serviceClient = (): SupabaseClient =>
  createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), opts);

export const randomPassword = (): string => `Pw-${randomBytes(18).toString("base64url")}`;

export type TestUser = { id: string; email: string; password: string };

/** Creates a confirmed auth user with a random password. Caller must delete it. */
export async function createTestUser(label: string): Promise<TestUser> {
  const email = `test-${label}-${randomUUID().slice(0, 8)}@example.test`;
  const password = randomPassword();
  const { data, error } = await serviceClient().auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`createUser failed: ${error?.message}`);
  return { id: data.user.id, email, password };
}

export async function deleteTestUser(id: string): Promise<void> {
  await serviceClient().auth.admin.deleteUser(id);
}

/** Creates an auth user plus an active `admins` row (local DB only). Pair with `deleteTestAdmin`. */
export async function createTestAdmin(label: string): Promise<TestUser> {
  const { testSql } = await import("./db");
  const u = await createTestUser(label);
  const sql = testSql();
  try {
    await sql`insert into admins (auth_user_id, email, display_name, active) values (${u.id}, ${u.email}, ${"E2E " + label}, true)`;
  } finally {
    await sql.end();
  }
  return u;
}

/** The admins row stays (audit_logs / order_events may reference it) but is deactivated; the auth user is deleted. */
export async function deleteTestAdmin(id: string): Promise<void> {
  const { testSql } = await import("./db");
  const sql = testSql();
  try {
    await sql`update admins set active = false where auth_user_id = ${id}`;
  } finally {
    await sql.end();
  }
  await deleteTestUser(id);
}
