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
// every customer email can carry the working private link. Layout: version(1) | iv(12) | ciphertext | tag(16).
// D-D22: the version byte names the key that sealed it, so TOKEN_ENCRYPTION_KEY can be rotated (the previous key
// stays readable as TOKEN_ENCRYPTION_KEY_PREVIOUS); it is also part of the AAD, so it cannot be altered.

const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = 1 + IV_BYTES;

type TokenKey = Buffer | string;
/** A single key, or a lookup by key version (undefined = unknown version). */
type TokenKeys = TokenKey | ((version: number) => TokenKey | undefined);

function parseKey(key: Buffer | string): Buffer {
  const k = typeof key === "string" ? Buffer.from(key, "base64") : key;
  if (k.length !== 32) throw new Error("Token encryption key must be 32 bytes.");
  return k;
}

function assertVersion(version: number): void {
  if (!Number.isInteger(version) || version < 1 || version > 255) throw new Error("Token key version must be 1-255.");
}

const versionedAad = (version: number, aad?: Uint8Array) => Buffer.concat([Buffer.of(version), aad ? Buffer.from(aad) : Buffer.alloc(0)]);

/** AES-256-GCM. `aad` (the token hash) binds the ciphertext to its row so it cannot be swapped between rows. */
export function encryptToken(token: string, key: TokenKey, aad?: Uint8Array, version = 1): Buffer {
  assertVersion(version);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", parseKey(key), iv);
  cipher.setAAD(versionedAad(version, aad));
  const body = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([Buffer.of(version), iv, body, cipher.getAuthTag()]);
}

/** Throws when the key version is unknown, or the key, the data or the AAD does not match (authentication failure). */
export function decryptToken(blob: Uint8Array, keys: TokenKeys, aad?: Uint8Array): string {
  const data = Buffer.from(blob);
  if (data.length <= HEADER_BYTES + TAG_BYTES) throw new Error("Invalid token ciphertext.");
  const version = data[0]!;
  const key = typeof keys === "function" ? keys(version) : keys;
  if (!key) throw new Error("Unknown token key version.");
  const decipher = createDecipheriv("aes-256-gcm", parseKey(key), data.subarray(1, HEADER_BYTES));
  decipher.setAAD(versionedAad(version, aad));
  decipher.setAuthTag(data.subarray(data.length - TAG_BYTES));
  return Buffer.concat([decipher.update(data.subarray(HEADER_BYTES, data.length - TAG_BYTES)), decipher.final()]).toString("utf8");
}

/** Current key version: TOKEN_ENCRYPTION_KEY_VERSION, default 1. TOKEN_ENCRYPTION_KEY_PREVIOUS is version - 1. */
function tokenKeyring(): { version: number; current: string | undefined; lookup: (version: number) => string | undefined } {
  const env = serverEnv();
  const version = env.TOKEN_ENCRYPTION_KEY_VERSION ?? 1;
  return {
    version,
    current: env.TOKEN_ENCRYPTION_KEY,
    lookup: (v) => (v === version ? env.TOKEN_ENCRYPTION_KEY : v === version - 1 ? env.TOKEN_ENCRYPTION_KEY_PREVIOUS : undefined),
  };
}

/** Ciphertext for a freshly issued token, or null when TOKEN_ENCRYPTION_KEY is not configured (local/test only). */
export function sealOrderToken(token: string): Buffer | null {
  const ring = tokenKeyring();
  return ring.current ? encryptToken(token, ring.current, hashToken(token), ring.version) : null;
}

/** The raw token for a stored row, or null when there is no ciphertext, no matching key, or it fails authentication. */
export function openOrderToken(ciphertext: Uint8Array | null | undefined, tokenHash: Uint8Array): string | null {
  if (!ciphertext) return null;
  try {
    const token = decryptToken(ciphertext, tokenKeyring().lookup, tokenHash);
    return safeEqual(hashToken(token), tokenHash) ? token : null;
  } catch {
    return null;
  }
}
