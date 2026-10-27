import { describe, expect, it } from "vitest";
import { getClientIp, originHost, rateLimitSubject } from "./request";

const h = (o: Record<string, string>) => new Headers(o);

describe("originHost", () => {
  it("returns the host, and null (cross-origin) for the null origin or garbage instead of throwing", () => {
    expect(originHost("https://shop.example")).toBe("shop.example");
    expect(originHost("http://localhost:3000")).toBe("localhost:3000");
    expect(originHost("null")).toBeNull();
    expect(originHost("")).toBeNull();
    expect(originHost("not a url")).toBeNull();
  });
});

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

describe("rateLimitSubject (D-D22)", () => {
  it("counts IPv6 clients by /64 and IPv4-mapped addresses as IPv4", () => {
    expect(rateLimitSubject("2001:db8:abcd:12:1:2:3:4")).toBe("2001:db8:abcd:12::/64");
    expect(rateLimitSubject("2001:0DB8:ABCD:0012:ffff::9")).toBe("2001:db8:abcd:12::/64");
    expect(rateLimitSubject("[2001:db8::1]")).toBe("2001:db8:0:0::/64");
    expect(rateLimitSubject("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(rateLimitSubject("::1")).toBe("0:0:0:0::/64");
    expect(rateLimitSubject("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitSubject("64:ff9b::203.0.113.7")).toBe("64:ff9b:0:0::/64");
  });
  it("leaves IPv4 and anything unparseable unchanged", () => {
    expect(rateLimitSubject("203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitSubject("unknown")).toBe("unknown");
    expect(rateLimitSubject("1:2:3")).toBe("1:2:3");
    expect(rateLimitSubject("1::2::3")).toBe("1::2::3");
    expect(rateLimitSubject("::ffff:999.0.0.1")).toBe("::ffff:999.0.0.1");
    expect(rateLimitSubject("g::1")).toBe("g::1");
  });
});
