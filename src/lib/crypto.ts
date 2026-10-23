import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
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

// ── Reversible token storage (D-D17) ─────────────────────────────────────────
// The SHA-256 hash stays the lookup key. The raw token is additionally stored AES-256-GCM encrypted so
// every customer email can carry the working private link. Layout: iv(12) | ciphertext | tag(16).

const IV_BYTES = 12;
const TAG_BYTES = 16;

function parseKey(key: Buffer | string): Buffer {
  const k = typeof key === "string" ? Buffer.from(key, "base64") : key;
  if (k.length !== 32) throw new Error("Token encryption key must be 32 bytes.");
  return k;
}

/** AES-256-GCM. `aad` (the token hash) binds the ciphertext to its row so it cannot be swapped between rows. */
export function encryptToken(token: string, key: Buffer | string, aad?: Uint8Array): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", parseKey(key), iv);
  if (aad) cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]);
}

/** Throws when the key, the data or the AAD does not match (authentication failure). */
export function decryptToken(blob: Uint8Array, key: Buffer | string, aad?: Uint8Array): string {
  const data = Buffer.from(blob);
  if (data.length <= IV_BYTES + TAG_BYTES) throw new Error("Invalid token ciphertext.");
  const decipher = createDecipheriv("aes-256-gcm", parseKey(key), data.subarray(0, IV_BYTES));
  if (aad) decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(data.subarray(data.length - TAG_BYTES));
  return Buffer.concat([decipher.update(data.subarray(IV_BYTES, data.length - TAG_BYTES)), decipher.final()]).toString("utf8");
}

/** Ciphertext for a freshly issued token, or null when TOKEN_ENCRYPTION_KEY is not configured (local/test only). */
export function sealOrderToken(token: string): Buffer | null {
  const key = serverEnv().TOKEN_ENCRYPTION_KEY;
  return key ? encryptToken(token, key, hashToken(token)) : null;
}

/** The raw token for a stored row, or null when there is no ciphertext, no key, or it fails authentication. */
export function openOrderToken(ciphertext: Uint8Array | null | undefined, tokenHash: Uint8Array): string | null {
  const key = serverEnv().TOKEN_ENCRYPTION_KEY;
  if (!ciphertext || !key) return null;
  try {
    const token = decryptToken(ciphertext, key, tokenHash);
    return safeEqual(hashToken(token), tokenHash) ? token : null;
  } catch {
    return null;
  }
}
