import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { serverEnv } from "../env";
import { authCookieOptions } from "./cookie-options";

/**
 * Supabase client for Auth only (never table data). Create one per request.
 * Cookie writes are ignored in Server Components; the proxy refreshes sessions and
 * Server Actions / Route Handlers can write them.
 */
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();
  const env = serverEnv();
  return createServerClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    cookieOptions: authCookieOptions(),
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (toSet) => {
        try {
          for (const { name, value, options } of toSet) cookieStore.set(name, value, options);
        } catch {
          // Called from a Server Component: the proxy handles the refresh.
        }
      },
    },
  });
}
