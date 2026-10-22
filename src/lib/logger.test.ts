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

describe("tracking token redaction (L-6)", () => {
  const token = "abcDEF123456_-abcDEF123456xyz";
  it("redacts t=<token> in bare query strings and free text", () => {
    expect(redactString(`t=${token}`)).not.toContain(token);
    expect(redactString(`failed for order ?t=${token}&x=1`)).not.toContain(token);
    expect(redactString(`param &t=${token}`)).not.toContain(token);
  });
  it("leaves short or unrelated t= values alone", () => {
    expect(redactString("format=json t=1")).toBe("format=json t=1");
  });
});
