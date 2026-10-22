import { describe, expect, it } from "vitest";
import { generateOrderToken, hashToken, sha256Hex } from "./crypto";

describe("crypto helpers", () => {
  it("generates 32-byte base64url tokens and hashes them with SHA-256", () => {
    const t = generateOrderToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateOrderToken()).not.toBe(t);
    expect(hashToken(t)).toHaveLength(32);
    expect(hashToken(t).toString("hex")).toBe(sha256Hex(t));
  });
});
