import { describe, expect, it } from "vitest";
import { parsePublicImagePath, publicCacheControl } from "./public-path";

const id = "0b6f5f1e-9c3a-4d0e-8a57-1f2b3c4d5e6f";

describe("parsePublicImagePath", () => {
  it("accepts product/{uuid}/{width}.webp", () => {
    expect(parsePublicImagePath(["product", id, "400.webp"])).toBe(`product/${id}/400.webp`);
    expect(parsePublicImagePath(["review", id, "1600.webp"])).toBe(`review/${id}/1600.webp`);
  });
  it.each([
    [[".." , id, "400.webp"]],
    [["product", "..", "400.webp"]],
    [["product", id, "..", "400.webp"]],
    [["", "product", id, "400.webp"]],
    [["product", id, "500.webp"]],
    [["product", id, "400.png"]],
    [["product", id, "400.webp.exe"]],
    [["product", "A/B", "400.webp"]],
    [["product", "a\b", "400.webp"]],
    [["product", "a%2fb", "400.webp"]],
    [["400.webp"]],
    [["product", "400.webp"]],
    [["a", "b", "c", "d", "400.webp"]],
    [["C:", id, "400.webp"]],
  ])("rejects %j", (path) => {
    expect(parsePublicImagePath(path)).toBeNull();
  });
});

describe("publicCacheControl", () => {
  it("keeps review photos short-lived so a takedown expires cached copies (D-D22)", () => {
    expect(publicCacheControl(`review/${id}/400.webp`)).toBe("public, max-age=300");
    expect(publicCacheControl(`product/${id}/400.webp`)).toBe("public, max-age=31536000, immutable");
  });
});
