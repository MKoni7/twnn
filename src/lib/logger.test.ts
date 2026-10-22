import { describe, expect, it } from "vitest";
import { redact, redactString } from "./logger";

describe("logger redaction", () => {
  it("redacts sensitive keys and nested values", () => {
    expect(redact({ token: "abc", nested: { Authorization: "Bearer x", ok: 1 } })).toEqual({
      token: "[redacted]",
      nested: { Authorization: "[redacted]", ok: 1 },
    });
  });

  it("strips query strings, emails and phones from text", () => {
    const s = redactString("GET https://s.test/order/1001?t=SECRET by jo@example.com call +1 416 555 0100");
    expect(s).not.toContain("SECRET");
    expect(s).not.toContain("jo@example.com");
    expect(s).not.toContain("416 555");
  });
});
