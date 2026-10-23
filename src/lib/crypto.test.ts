import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { decryptToken, encryptToken, generateOrderToken, hashToken, sha256Hex } from "./crypto";

describe("crypto helpers", () => {
  it("generates 32-byte base64url tokens and hashes them with SHA-256", () => {
    const t = generateOrderToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateOrderToken()).not.toBe(t);
    expect(hashToken(t)).toHaveLength(32);
    expect(hashToken(t).toString("hex")).toBe(sha256Hex(t));
  });
});

describe("token encryption (D-D17)", () => {
  const key = randomBytes(32);

  it("round-trips and uses a fresh IV each time", () => {
    const t = generateOrderToken();
    const a = encryptToken(t, key, hashToken(t));
    const b = encryptToken(t, key, hashToken(t));
    expect(a.equals(b)).toBe(false);
    expect(a.includes(Buffer.from(t))).toBe(false);
    expect(decryptToken(a, key, hashToken(t))).toBe(t);
    expect(decryptToken(a, key.toString("base64"), hashToken(t))).toBe(t);
  });

  it("fails when the ciphertext is tampered with", () => {
    const t = generateOrderToken();
    const blob = encryptToken(t, key, hashToken(t));
    for (const index of [0, 14, blob.length - 1]) {
      const bad = Buffer.from(blob);
      bad[index] = bad[index]! ^ 0x01;
      expect(() => decryptToken(bad, key, hashToken(t))).toThrow();
    }
    expect(() => decryptToken(blob.subarray(0, 20), key, hashToken(t))).toThrow();
  });

  it("fails with a different key or when bound to a different row", () => {
    const t = generateOrderToken();
    const blob = encryptToken(t, key, hashToken(t));
    expect(() => decryptToken(blob, randomBytes(32), hashToken(t))).toThrow();
    expect(() => decryptToken(blob, key, hashToken(generateOrderToken()))).toThrow();
  });

  it("rejects keys that are not 32 bytes", () => {
    expect(() => encryptToken("x", randomBytes(16))).toThrow();
  });
});
