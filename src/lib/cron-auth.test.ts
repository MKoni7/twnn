import { describe, expect, it } from "vitest";
import { isCronAuthorized } from "./cron-auth";

describe("isCronAuthorized", () => {
  it("accepts the exact bearer secret", () => {
    expect(isCronAuthorized("Bearer s3cret-value", "s3cret-value")).toBe(true);
  });
  it("rejects wrong, missing and malformed headers", () => {
    expect(isCronAuthorized("Bearer nope", "s3cret-value")).toBe(false);
    expect(isCronAuthorized(null, "s3cret-value")).toBe(false);
    expect(isCronAuthorized("s3cret-value", "s3cret-value")).toBe(false);
    expect(isCronAuthorized("Basic s3cret-value", "s3cret-value")).toBe(false);
    expect(isCronAuthorized("Bearer ", "s3cret-value")).toBe(false);
  });
  it("rejects everything when the secret is unset", () => {
    expect(isCronAuthorized("Bearer anything", undefined)).toBe(false);
    expect(isCronAuthorized("Bearer ", undefined)).toBe(false);
  });
});
