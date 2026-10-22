import "server-only";
import { appEnv } from "../env";

/** Session cookies are never readable by scripts (the browser does not use supabase-js) (M-1). */
export function authCookieOptions() {
  const env = appEnv();
  return { httpOnly: true, secure: env !== "local" && env !== "test", sameSite: "lax" as const, path: "/" };
}
