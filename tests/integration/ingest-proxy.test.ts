import "../support/load-env";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetServerEnvCache } from "@/lib/env";
import { GET, POST } from "@/app/ingest/[...path]/route";

// M7 AC3 / M8 (D-D26, D-D28): the same-origin /ingest PostHog proxy is a narrow allow-list. Server-level checks that
// need no browser. `fetch` is replaced by a recorder for the whole file, so nothing here can reach PostHog.

const upstream = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const saved = { key: process.env.NEXT_PUBLIC_POSTHOG_KEY, target: process.env.POSTHOG_PROXY_TARGET, fetch: globalThis.fetch };

function setEnv(key: string | undefined, target?: string) {
  if (key === undefined) delete process.env.NEXT_PUBLIC_POSTHOG_KEY;
  else process.env.NEXT_PUBLIC_POSTHOG_KEY = key;
  if (target === undefined) delete process.env.POSTHOG_PROXY_TARGET;
  else process.env.POSTHOG_PROXY_TARGET = target;
  resetServerEnvCache();
}

const req = (method: string, path: string, init: RequestInit = {}) => new Request(`http://localhost:3100${path}`, { method, ...init });

beforeAll(() => {
  globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) => upstream(String(url instanceof Request ? url.url : url), init)) as typeof fetch;
});
beforeEach(() => {
  upstream.mockReset();
  upstream.mockImplementation(async () => new Response(JSON.stringify({ status: 1 }), { status: 200, headers: { "content-type": "application/json", "set-cookie": "ph=1", "content-encoding": "gzip" } }));
  setEnv("phc_test_fake_key");
});
afterAll(() => {
  globalThis.fetch = saved.fetch;
  setEnv(saved.key, saved.target);
});

describe("/ingest proxy", () => {
  it("is off (404, nothing forwarded) while NEXT_PUBLIC_POSTHOG_KEY is unset", async () => {
    setEnv(undefined);
    expect((await POST(req("POST", "/ingest/e/", { body: "{}" }))).status).toBe(404);
    expect((await GET(req("GET", "/ingest/static/array.js"))).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("answers 404 for flags, decide, remote config, session recording and anything not allow-listed, never forwarding", async () => {
    const paths: [string, string][] = [
      ["POST", "/ingest/flags/"],
      ["POST", "/ingest/flags/?v=2&compression=base64"],
      ["POST", "/ingest/decide/"],
      ["POST", "/ingest/s/"],
      ["POST", "/ingest/engage/"],
      ["POST", "/ingest/e/extra"],
      ["POST", "/ingest/static/array.js"], // static is GET only
      ["GET", "/ingest/e/"], // events are POST only
      ["GET", "/ingest/array/phc_test_fake_key/config"],
      ["GET", "/ingest/array/phc_test_fake_key/config.js"],
      ["GET", "/ingest/static/../flags/"],
      ["GET", "/ingest/static/a/b.js"],
      ["GET", "/ingest/"],
    ];
    for (const [method, path] of paths) {
      const res = await (method === "POST" ? POST : GET)(req(method, path, method === "POST" ? { body: "{}" } : {}));
      expect(res.status, `${method} ${path}`).toBe(404);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it("rejects a body over 1 MB with 413 before forwarding (declared and streamed)", async () => {
    const big = new Uint8Array(1_000_001);
    const declared = await POST(req("POST", "/ingest/e/", { body: big, headers: { "content-length": String(big.byteLength) } }));
    expect(declared.status).toBe(413);
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < 11; i++) c.enqueue(new Uint8Array(100_000));
        c.close();
      },
    });
    const streamed = await POST(new Request("http://localhost:3100/ingest/batch/", { method: "POST", body: stream, duplex: "half" } as RequestInit));
    expect(streamed.status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("forwards an event post with only allow-listed headers, no cookies, no client IP, and returns no set-cookie", async () => {
    const res = await POST(
      req("POST", "/ingest/e/?ip=0&_=1", {
        body: '{"api_key":"phc_test_fake_key","batch":[]}',
        headers: {
          "content-type": "application/json",
          cookie: "sb-local-auth-token=SECRET_SESSION; other=1",
          authorization: "Bearer SECRET",
          "x-forwarded-for": "203.0.113.9",
          "x-real-ip": "203.0.113.9",
          referer: "http://localhost:3100/order/1?t=SECRET_TOKEN",
          origin: "http://localhost:3100",
          "user-agent": "vitest",
        },
      }),
    );
    expect(res.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
    const [url, init] = upstream.mock.calls[0]!;
    expect(url).toBe("https://us.i.posthog.com/e/?ip=0&_=1");
    const sent = new Headers(init?.headers);
    for (const h of ["cookie", "authorization", "x-forwarded-for", "x-real-ip", "referer", "origin"]) expect(sent.get(h), h).toBeNull();
    expect(sent.get("content-type")).toBe("application/json");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("content-encoding")).toBeNull();
  });

  it("serves allow-listed static scripts from the assets host; an invalid or non-PostHog target is rejected by env validation", async () => {
    const ok = await GET(req("GET", "/ingest/static/array.js"));
    expect(ok.status).toBe(200);
    expect(upstream.mock.calls[0]![0]).toBe("https://us-assets.i.posthog.com/static/array.js");

    upstream.mockClear();
    for (const target of ["http://127.0.0.1:1", "https://evil.example.com", "https://us.i.posthog.com:8443", "https://user:pw@us.i.posthog.com"]) {
      setEnv("phc_test_fake_key", target);
      await expect(POST(req("POST", "/ingest/e/", { body: "{}" })), target).rejects.toThrow(/POSTHOG_PROXY_TARGET/);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it("an upstream failure is a 502 and nothing else leaks", async () => {
    upstream.mockRejectedValueOnce(new Error("connect ECONNREFUSED us.i.posthog.com"));
    const res = await POST(req("POST", "/ingest/e/", { body: "{}" }));
    expect(res.status).toBe(502);
    expect(await res.text()).toBe("");
  });
});
