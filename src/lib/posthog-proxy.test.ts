import { describe, expect, it } from "vitest";
import { BodyTooLargeError, filterRequestHeaders, filterResponseHeaders, parsePosthogTarget, readBodyCapped, resolveIngestRoute } from "./posthog-proxy";

describe("resolveIngestRoute", () => {
  it("allows the posthog-js ingestion endpoints on POST, with or without the trailing slash", () => {
    for (const p of ["/e", "/e/", "/i/v0/e", "/i/v0/e/", "/batch", "/batch/"]) {
      expect(resolveIngestRoute("POST", `/ingest${p}`)).toEqual({ upstream: "api", path: p });
    }
  });
  it("serves extension bundles from the assets host on GET only", () => {
    expect(resolveIngestRoute("GET", "/ingest/static/surveys.js")).toEqual({ upstream: "assets", path: "/static/surveys.js" });
    expect(resolveIngestRoute("POST", "/ingest/static/surveys.js")).toBeNull();
    expect(resolveIngestRoute("GET", "/ingest/static/a/b.js")).toBeNull();
    expect(resolveIngestRoute("GET", "/ingest/static/..%2f..%2fx.js")).toBeNull();
    expect(resolveIngestRoute("GET", "/ingest/static/.hidden.js")).toBeNull();
    expect(resolveIngestRoute("GET", "/ingest/static/app.css")).toBeNull();
  });
  it("rejects flags, decide, remote config, recordings, other methods and anything else", () => {
    for (const p of ["/flags/", "/decide/", "/array/phc_x/config", "/array/phc_x/config.js", "/s/", "/i/v1/logs", "/engage/", "/api/projects/", "/", "/e/x", "/E/"]) {
      expect(resolveIngestRoute("POST", `/ingest${p}`)).toBeNull();
      expect(resolveIngestRoute("GET", `/ingest${p}`)).toBeNull();
    }
    expect(resolveIngestRoute("GET", "/ingest/e/")).toBeNull();
    expect(resolveIngestRoute("PUT", "/ingest/e/")).toBeNull();
    expect(resolveIngestRoute("DELETE", "/ingest/batch/")).toBeNull();
    expect(resolveIngestRoute("POST", "/other/e/")).toBeNull();
    expect(resolveIngestRoute("POST", "/ingest")).toBeNull();
  });
});

describe("header filtering", () => {
  it("forwards only content-type, content-encoding, user-agent and accept", () => {
    const out = filterRequestHeaders(
      new Headers({
        "content-type": "text/plain",
        "content-encoding": "gzip",
        "user-agent": "UA",
        accept: "*/*",
        cookie: "sb-abc-auth-token=secret",
        authorization: "Bearer x",
        "x-forwarded-for": "1.2.3.4",
        "x-real-ip": "1.2.3.4",
        "x-vercel-forwarded-for": "1.2.3.4",
        referer: "https://shop.example/order/BS-1?t=tok",
        origin: "https://shop.example",
      }),
    );
    expect([...out.keys()].sort()).toEqual(["accept", "content-encoding", "content-type", "user-agent"]);
  });
  it("returns content-type and cache-control only, never cookies or decoding headers", () => {
    const out = filterResponseHeaders(
      new Headers({ "content-type": "application/json", "cache-control": "max-age=60", "set-cookie": "a=b", "content-encoding": "gzip", "content-length": "5", "access-control-allow-origin": "*" }),
    );
    expect([...out.keys()].sort()).toEqual(["cache-control", "content-type"]);
    expect(out.get("cache-control")).toBe("max-age=60");
  });
  it("defaults to no-store when upstream sends no cache-control", () => {
    expect(filterResponseHeaders(new Headers({ "content-type": "text/plain" })).get("cache-control")).toBe("no-store");
  });
});

describe("parsePosthogTarget", () => {
  it("defaults to the US cloud and derives the assets host", () => {
    expect(parsePosthogTarget(undefined)).toEqual({ api: "https://us.i.posthog.com", assets: "https://us-assets.i.posthog.com" });
    expect(parsePosthogTarget("https://eu.i.posthog.com/")).toEqual({ api: "https://eu.i.posthog.com", assets: "https://eu-assets.i.posthog.com" });
  });
  it("rejects anything that is not an https origin on posthog.com", () => {
    for (const v of [
      "http://us.i.posthog.com",
      "https://evil.example",
      "https://posthog.com.evil.example",
      "https://evilposthog.com",
      "https://user:pw@us.i.posthog.com",
      "https://us.i.posthog.com:8443",
      "https://us.i.posthog.com/x",
      "https://us.i.posthog.com/?a=1",
      "not a url",
    ]) {
      expect(parsePosthogTarget(v), v).toBeNull();
    }
  });
});

describe("readBodyCapped", () => {
  const req = (body: BodyInit) => new Request("https://x.test/ingest/e/", { method: "POST", body });
  it("returns the exact body bytes", async () => {
    const bytes = new Uint8Array([0x1f, 0x8b, 0, 255, 7]);
    expect([...(await readBodyCapped(req(bytes), 100))]).toEqual([...bytes]);
  });
  it("rejects a body over the cap, declared or streamed", async () => {
    await expect(readBodyCapped(req("x".repeat(11)), 10)).rejects.toBeInstanceOf(BodyTooLargeError);
    const lying = { headers: new Headers({ "content-length": "1" }), body: new Blob(["x".repeat(50)]).stream() };
    await expect(readBodyCapped(lying, 10)).rejects.toBeInstanceOf(BodyTooLargeError);
    await expect(readBodyCapped({ headers: new Headers({ "content-length": "11" }), body: null }, 10)).rejects.toBeInstanceOf(BodyTooLargeError);
  });
  it("treats a missing body as empty", async () => {
    expect((await readBodyCapped({ headers: new Headers(), body: null }, 10)).byteLength).toBe(0);
  });
});
