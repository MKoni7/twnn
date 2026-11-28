import { describe, expect, it } from "vitest";
import { YUPOO_RECEIVER_PATH, yupooBookmarkletHref, yupooBookmarkletSource } from "./yupoo-bookmarklet";

describe("yupoo bookmarklet", () => {
  it("is a single line of valid JavaScript pinned to the given origin", () => {
    const src = yupooBookmarkletSource("https://www.twnn.ca");
    expect(src).not.toContain("\n");
    expect(src).toContain(`var T="https://www.twnn.ca",R=T+"${YUPOO_RECEIVER_PATH}"`);
    expect(() => new Function(src)).not.toThrow();
  });

  it("encodes into a javascript: href that decodes back to the source", () => {
    const href = yupooBookmarkletHref("https://www.twnn.ca");
    expect(href.startsWith("javascript:")).toBe(true);
    expect(decodeURIComponent(href.slice("javascript:".length))).toBe(yupooBookmarkletSource("https://www.twnn.ca"));
  });

  it("falls back to the big and medium copies when the original cannot be read", () => {
    const src = yupooBookmarkletSource("https://www.twnn.ca");
    expect(src).toContain('"/big."+ext');
    expect(src).toContain('"/medium.$1"');
    expect(src).toContain('cache:"no-store"');
  });

  it("escapes the origin as a string literal", () => {
    expect(yupooBookmarkletSource('https://x"y')).toContain('var T="https://x\\"y"');
  });

  it("runs on Yupoo, Taobao, Tmall and Weidian pages and lists their photo hosts", () => {
    const src = yupooBookmarkletSource("https://www.twnn.ca");
    expect(src).toContain("x\\.yupoo\\.com");
    expect(src).toContain("taobao\\.com|tmall\\.com|tmall\\.hk");
    expect(src).toContain("weidian\\.com");
    expect(src).toContain("alicdn\\.com");
    expect(src).toContain("si\\.geilicdn\\.com");
    expect(src).toContain("MAX=50");
  });
});
