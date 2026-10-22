import { describe, expect, it } from "vitest";
import { getClientIp } from "./request";

const h = (o: Record<string, string>) => new Headers(o);

describe("getClientIp", () => {
  it("prefers x-vercel-forwarded-for, then x-real-ip", () => {
    expect(getClientIp(h({ "x-vercel-forwarded-for": "1.1.1.1", "x-real-ip": "2.2.2.2", "x-forwarded-for": "3.3.3.3" }), true)).toBe("1.1.1.1");
    expect(getClientIp(h({ "x-real-ip": "2.2.2.2", "x-forwarded-for": "3.3.3.3" }), true)).toBe("2.2.2.2");
  });
  it("ignores X-Forwarded-For unless explicitly trusted", () => {
    expect(getClientIp(h({ "x-forwarded-for": "9.9.9.9, 8.8.8.8" }), false)).toBe("unknown");
    expect(getClientIp(h({ "x-forwarded-for": "9.9.9.9, 8.8.8.8" }), true)).toBe("9.9.9.9");
  });
  it("returns unknown without any usable header", () => {
    expect(getClientIp(h({}), true)).toBe("unknown");
    expect(getClientIp(h({ "x-real-ip": "  " }), false)).toBe("unknown");
  });
});
