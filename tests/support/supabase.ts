import { randomBytes, randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireEnv } from "./load-env";

const opts = { auth: { persistSession: false, autoRefreshToken: false } } as const;

export const anonClient = (): SupabaseClient =>
  createClient(requireEnv("NEXT_PUBLIC_SUPABASE_URL"), requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"), opts);

export const serviceClient = (): SupabaseClient =>
  createClient(requireEnv("NEXT_PUBLIC_SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), opts);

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
