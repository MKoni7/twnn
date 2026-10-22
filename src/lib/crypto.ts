import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { serverEnv } from "./env";

export function sha256(input: string | Uint8Array): Buffer {
  return createHash("sha256").update(input).digest();
}

export function sha256Hex(input: string | Uint8Array): string {
  return sha256(input).toString("hex");
}

/** Order tracking token: 32 random bytes, base64url (docs/SECURITY.md §4). Shown once, never stored. */
export function generateOrderToken(): string {
  return randomBytes(32).toString("base64url");
}

/** SHA-256 of the presented token; this is what order_access_tokens.token_hash stores. */
export function hashToken(token: string): Buffer {
  return sha256(token);
}

export function safeEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Hash of a client IP for rate limiting and audit logs (optionally peppered). Never store raw IPs. */
export function hashIp(ip: string, pepper = serverEnv().TOKEN_HASH_PEPPER ?? ""): string {
  return sha256Hex(`${pepper}:${ip}`);
}
