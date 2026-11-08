import { describe, expect, it, vi } from "vitest";
import {
  checkFetchUrl,
  fetchImageSafely,
  fetchPageSafely,
  isBlockedIp,
  parseFetchUrl,
  type Resolver,
  SsrfError,
  type Transport,
  type TransportResponse,
} from "./ssrf";

const publicResolver: Resolver = async () => [{ address: "93.184.216.34", family: 4 }];
const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "OK";
  } catch (e) {
    if (e instanceof SsrfError) return e.code;
    throw e;
  }
};

describe("isBlockedIp (IPv4)", () => {
  it.each([
    "0.0.0.0", "0.255.255.255", "10.0.0.1", "10.255.255.255", "100.64.0.1", "100.100.100.200", "100.127.255.255",
    "127.0.0.1", "127.255.255.254", "169.254.169.254", "169.254.0.1", "172.16.0.1", "172.31.255.255",
    "192.0.0.1", "192.0.2.5", "192.88.99.1", "192.168.1.1", "198.18.0.1", "198.19.255.255", "198.51.100.7", "203.0.113.9",
    "224.0.0.1", "239.255.255.250", "240.0.0.1", "255.255.255.255",
  ])("blocks %s", (ip) => expect(isBlockedIp(ip)).toBe(true));

  it.each(["1.1.1.1", "8.8.8.8", "93.184.216.34", "100.63.255.255", "100.128.0.1", "172.15.255.255", "172.32.0.1", "169.253.1.1", "192.169.0.1", "198.17.0.1", "223.255.255.255"])(
    "allows public %s",
    (ip) => expect(isBlockedIp(ip)).toBe(false),
  );

  it("blocks malformed input", () => {
    for (const bad of ["", "999.1.1.1", "1.2.3", "abc", "1.2.3.4.5", "01.2.3.4x"]) expect(isBlockedIp(bad)).toBe(true);
  });
});

describe("isBlockedIp (IPv6)", () => {
  it.each([
    "::", "::1", "::2", "fe80::1", "fe80::abcd:1", "febf::1", "fc00::1", "fd00::1", "fd12:3456::1", "fec0::1",
    "ff02::1", "ff00::", "2001:db8::1", "2001::1", "2001:1::1", "2001:1ff::1", "3fff::1", "100::1", "64:ff9b:1::1",
    "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.1.2.3", "::ffff:169.254.169.254", "::ffff:192.168.0.1", "::ffff:100.64.0.1",
    "64:ff9b::7f00:1", "64:ff9b::a9fe:a9fe", "2002:7f00:1::1", "2002:a9fe:a9fe::1", "::127.0.0.1", "0:0:0:0:0:0:0:1",
  ])("blocks %s", (ip) => expect(isBlockedIp(ip)).toBe(true));

  it.each(["2606:4700:4700::1111", "2001:4860:4860::8888", "2a00:1450:4009:81f::200e", "::ffff:8.8.8.8", "::ffff:5db8:d822", "64:ff9b::808:808", "2002:808:808::1"])(
    "allows public %s",
    (ip) => expect(isBlockedIp(ip)).toBe(false),
  );

  it("blocks zone ids and malformed literals", () => {
    for (const bad of ["fe80::1%eth0", "1::2::3", "12345::1", "g::1", "1:2:3:4:5:6:7:8:9"]) expect(isBlockedIp(bad)).toBe(true);
  });
});

describe("parseFetchUrl", () => {
  it("allows plain https URLs", () => {
    expect(parseFetchUrl("https://cdn.example.test/a/b.jpg?x=1").hostname).toBe("cdn.example.test");
  });

  it("rejects non-https schemes, credentials, odd ports and junk", () => {
    for (const bad of [
      "http://example.test/a.jpg", "ftp://example.test/a.jpg", "file:///etc/passwd", "gopher://x", "javascript:alert(1)", "data:image/png;base64,AAAA",
      "https://user:pw@example.test/a.jpg", "https://example.test:8443/a.jpg", "https://example.test:80/a.jpg", "not a url", "",
    ]) {
      expect(() => parseFetchUrl(bad), bad).toThrow(SsrfError);
    }
  });

  it("rejects loopback, private and metadata addresses written in every notation", () => {
    for (const bad of [
      "https://127.0.0.1/", "https://127.1/", "https://2130706433/", "https://0x7f000001/", "https://017700000001/", "https://0177.0.0.1/",
      "https://0x7f.0.0.1/", "https://10.0.0.5/x.jpg", "https://192.168.0.10/", "https://172.16.0.1/", "https://169.254.169.254/latest/meta-data/",
      "https://2852039166/", "https://0xa9fea9fe/", "https://100.100.100.200/", "https://0.0.0.0/", "https://0/",
      "https://[::1]/", "https://[::ffff:127.0.0.1]/", "https://[::ffff:7f00:1]/", "https://[fd00::1]/", "https://[fe80::1]/", "https://[::]/",
      "https://[64:ff9b::7f00:1]/", "https://localhost/", "https://LOCALHOST./", "https://app.localhost/", "https://db.internal/", "https://printer.local/",
    ]) {
      expect(() => parseFetchUrl(bad), bad).toThrow(SsrfError);
    }
  });

  it("http decimal/hex IP tricks fail on the scheme too", () => {
    expect(() => parseFetchUrl("http://2130706433/")).toThrow(/https/);
    expect(() => parseFetchUrl("http://0x7f000001/")).toThrow(/https/);
  });
});

describe("DNS vetting", () => {
  it("refuses hosts that resolve to private space, including mixed answers", async () => {
    const priv: Resolver = async () => [{ address: "10.0.0.8", family: 4 }];
    const mixed: Resolver = async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ];
    const v6: Resolver = async () => [{ address: "::1", family: 6 }];
    expect(await codeOf(checkFetchUrl("https://cdn.example.test/a.jpg", priv))).toBe("BLOCKED");
    expect(await codeOf(checkFetchUrl("https://cdn.example.test/a.jpg", mixed))).toBe("BLOCKED");
    expect(await codeOf(checkFetchUrl("https://cdn.example.test/a.jpg", v6))).toBe("BLOCKED");
    expect(await codeOf(checkFetchUrl("https://cdn.example.test/a.jpg", async () => []))).toBe("DNS");
    expect(await codeOf(checkFetchUrl("https://cdn.example.test/a.jpg", async () => { throw new Error("ENOTFOUND"); }))).toBe("DNS");
    expect(await codeOf(checkFetchUrl("https://cdn.example.test/a.jpg", publicResolver))).toBe("OK");
  });
});

const response = (over: Partial<TransportResponse> & { chunks?: Uint8Array[] }): TransportResponse => ({
  status: 200,
  headers: { "content-type": "image/png" },
  body: (async function* () {
    for (const c of over.chunks ?? [new Uint8Array([1, 2, 3])]) yield c;
  })(),
  destroy: () => {},
  ...over,
});

describe("fetchImageSafely", () => {
  it("connects to the vetted address, not the hostname (anti-rebinding)", async () => {
    const seen: { host: string; address: string }[] = [];
    const transport: Transport = async ({ url, address }) => {
      seen.push({ host: url.hostname, address: address.address });
      return response({});
    };
    const r = await fetchImageSafely("https://cdn.example.test/a.png", { resolve: publicResolver, transport });
    expect(r.bytes.length).toBe(3);
    expect(seen).toEqual([{ host: "cdn.example.test", address: "93.184.216.34" }]);
  });

  it("resolves once per hop: a second answer that would rebind is never consulted", async () => {
    const resolve = vi.fn<Resolver>().mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }]).mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
    const transport: Transport = async ({ address }) => {
      expect(address.address).toBe("93.184.216.34");
      return response({});
    };
    await fetchImageSafely("https://rebind.example.test/a.png", { resolve, transport });
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it("re-validates every redirect hop and caps hops at 3", async () => {
    const redirectTo = (location: string): Transport => async () => response({ status: 302, headers: { location } });
    expect(await codeOf(fetchImageSafely("https://a.example.test/x", { resolve: publicResolver, transport: redirectTo("https://169.254.169.254/latest/") }))).toBe("BLOCKED");
    expect(await codeOf(fetchImageSafely("https://a.example.test/x", { resolve: publicResolver, transport: redirectTo("http://b.example.test/y") }))).toBe("BAD_URL");
    expect(await codeOf(fetchImageSafely("https://a.example.test/x", { resolve: publicResolver, transport: redirectTo("/loop") }))).toBe("REDIRECTS");

    let hops = 0;
    const chain: Transport = async () => (hops++ < 3 ? response({ status: 301, headers: { location: `https://h${hops}.example.test/n` } }) : response({}));
    expect((await fetchImageSafely("https://a.example.test/x", { resolve: publicResolver, transport: chain })).bytes.length).toBe(3);
    expect(hops).toBe(4);

    const hostile: Resolver = async (host) => (host === "evil.example.test" ? [{ address: "10.1.1.1", family: 4 }] : [{ address: "93.184.216.34", family: 4 }]);
    expect(await codeOf(fetchImageSafely("https://a.example.test/x", { resolve: hostile, transport: redirectTo("https://evil.example.test/p.png") }))).toBe("BLOCKED");
  });

  it("requires status 200 and an image content type", async () => {
    expect(await codeOf(fetchImageSafely("https://a.example.test/x", { resolve: publicResolver, transport: async () => response({ status: 404 }) }))).toBe("HTTP");
    expect(await codeOf(fetchImageSafely("https://a.example.test/x", { resolve: publicResolver, transport: async () => response({ headers: { "content-type": "text/html" } }) }))).toBe("NOT_IMAGE");
    expect(await codeOf(fetchImageSafely("https://a.example.test/x", { resolve: publicResolver, transport: async () => response({ headers: {} }) }))).toBe("NOT_IMAGE");
    expect(await codeOf(fetchImageSafely("https://a.example.test/x", { resolve: publicResolver, transport: async () => response({ headers: { "content-type": "Image/JPEG; charset=x" } }) }))).toBe("OK");
  });

  it("enforces the size limit by header and by streamed bytes", async () => {
    expect(await codeOf(fetchImageSafely("https://a.example.test/x", { resolve: publicResolver, maxBytes: 100, transport: async () => response({ headers: { "content-type": "image/png", "content-length": "101" } }) }))).toBe("TOO_LARGE");
    const big = [new Uint8Array(60), new Uint8Array(60)];
    expect(await codeOf(fetchImageSafely("https://a.example.test/x", { resolve: publicResolver, maxBytes: 100, transport: async () => response({ chunks: big }) }))).toBe("TOO_LARGE");
  });

  it("times out slow servers", async () => {
    const slow: Transport = ({ signal }) => new Promise((_res, rej) => signal.addEventListener("abort", () => rej(new Error("aborted"))));
    expect(await codeOf(fetchImageSafely("https://a.example.test/x", { resolve: publicResolver, transport: slow, timeoutMs: 30 }))).toBe("TIMEOUT");
  });

  it("never reaches the transport for blocked targets", async () => {
    const transport = vi.fn<Transport>();
    for (const url of ["https://127.0.0.1/a.png", "https://[::1]/a.png", "https://2130706433/a.png", "http://example.test/a.png", "https://169.254.169.254/latest/meta-data/"]) {
      expect(await codeOf(fetchImageSafely(url, { resolve: publicResolver, transport }))).not.toBe("OK");
    }
    expect(transport).not.toHaveBeenCalled();
  });
});

describe("fetchPageSafely (album pages, D-D31)", () => {
  const redirectTo = (location: string): Transport => async () => response({ status: 302, headers: { location } });
  it("returns HTML text and sends an HTML Accept header", async () => {
    let accept: string | undefined;
    const transport: Transport = async (args) => {
      accept = args.accept;
      return response({ headers: { "content-type": "text/html; charset=utf-8" }, chunks: [new TextEncoder().encode("<h1>hi</h1>")] });
    };
    const r = await fetchPageSafely("https://shop.x.yupoo.example/albums/1", { resolve: publicResolver, transport });
    expect(r.html).toBe("<h1>hi</h1>");
    expect(accept?.startsWith("text/html")).toBe(true);
  });

  it("refuses non-HTML responses and keeps every SSRF rule", async () => {
    expect(await codeOf(fetchPageSafely("https://a.example.test/x", { resolve: publicResolver, transport: async () => response({ headers: { "content-type": "image/png" } }) }))).toBe("NOT_IMAGE");
    expect(await codeOf(fetchPageSafely("https://a.example.test/x", { resolve: publicResolver, transport: redirectTo("https://169.254.169.254/") }))).toBe("BLOCKED");
    expect(await codeOf(fetchPageSafely("https://127.0.0.1/x", { resolve: publicResolver, transport: vi.fn<Transport>() }))).toBe("BLOCKED");
    expect(await codeOf(fetchPageSafely("https://a.example.test/x", { resolve: publicResolver, maxBytes: 10, transport: async () => response({ headers: { "content-type": "text/html" }, chunks: [new Uint8Array(11)] }) }))).toBe("TOO_LARGE");
  });
});
