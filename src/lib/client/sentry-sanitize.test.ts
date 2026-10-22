import { describe, expect, it } from "vitest";
import { sanitizeSentryEvent } from "./sentry-sanitize";

const token = "abcDEF123456_-abcDEF123456xyz";

describe("sanitizeSentryEvent", () => {
  it("scrubs tokens, emails and sensitive keys from extra, contexts, tags and the request", () => {
    const event = sanitizeSentryEvent({
      message: `bad link /order/1001?t=${token}`,
      request: { url: `https://s.test/order/1001?t=${token}`, cookies: { a: "b" }, headers: { cookie: "x", accept: "y" } },
      user: { email: "jo@example.com" },
      extra: { note: `see t=${token} from jo@example.com`, authToken: "zzz" },
      contexts: { custom: { url: `/x?t=${token}`, password: "p" } },
      tags: { path: `a&t=${token}` },
    });
    const json = JSON.stringify(event);
    expect(json).not.toContain(token);
    expect(json).not.toContain("jo@example.com");
    expect(json).not.toContain("zzz");
    expect(event).not.toHaveProperty("user");
    expect((event as { request: { headers: Record<string, string> } }).request.headers).toEqual({ accept: "y" });
  });
  it("works for transaction-shaped events", () => {
    const ev = sanitizeSentryEvent({ transaction: `GET /order?t=${token}`, spans: [{ description: `GET /x?t=${token}` }] });
    expect(JSON.stringify(ev)).not.toContain(token);
  });
});
