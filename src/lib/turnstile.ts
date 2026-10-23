import "server-only";
import { appEnv, serverEnv } from "./env";
import { logger } from "./logger";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * Verifies a Turnstile token server-side. Fails closed on network errors.
 * With no TURNSTILE_SECRET_KEY, any non-empty token is accepted only when APP_ENV is local/test AND
 * NODE_ENV is not "production" (L-1); everywhere else a missing secret fails closed.
 */
export async function verifyTurnstile(token: string | null | undefined, ip?: string): Promise<boolean> {
  if (!token) return false;
  const secret = serverEnv().TURNSTILE_SECRET_KEY;
  if (!secret) {
    const env = appEnv();
    if ((env === "local" || env === "test") && process.env.NODE_ENV !== "production") {
      logger.warn("Turnstile secret not configured; accepting token (local/test only).");
      return true;
    }
    return false;
  }
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip && ip !== "unknown") body.set("remoteip", ip);
    const res = await fetch(VERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(5000), cache: "no-store" });
    if (!res.ok) return false;
    const json = (await res.json()) as { success?: boolean; hostname?: string };
    if (json.success !== true) return false;
    // Deployed environments only accept tokens issued for our own host (D-D18).
    const env = appEnv();
    if (env === "staging" || env === "production") return json.hostname === new URL(serverEnv().APP_BASE_URL).hostname;
    return true;
  } catch {
    logger.warn("Turnstile verification request failed.");
    return false;
  }
}
