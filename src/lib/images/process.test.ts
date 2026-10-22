import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { detectImageType, ImageError, processImage } from "./process";

async function make(width: number, height: number, format: "jpeg" | "png" | "webp" = "png") {
  const base = sharp({ create: { width, height, channels: 3, background: { r: 120, g: 80, b: 60 } } });
  return format === "jpeg" ? base.jpeg().toBuffer() : format === "webp" ? base.webp().toBuffer() : base.png().toBuffer();
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof ImageError ? e.code : "OTHER";
  }
  return "NONE";
};

describe("processImage", () => {
  it("re-encodes to WebP at 400/800/1600 without upscaling", async () => {
    const out = await processImage(await make(2000, 2500, "jpeg"), { maxBytes: 4_000_000 });
    expect(out.variants.map((v) => v.width)).toEqual([400, 800, 1600]);
    expect(out.variants.map((v) => v.outWidth)).toEqual([400, 800, 1600]);
    expect(out.variants[0]!.outHeight).toBe(500);
    expect(out.width).toBe(1600);
    expect(out.height).toBe(2000);
    for (const v of out.variants) expect((await sharp(v.buffer).metadata()).format).toBe("webp");
  });

  it("never enlarges a small source", async () => {
    const out = await processImage(await make(300, 300), { maxBytes: 4_000_000 });
    expect(out.variants.map((v) => v.outWidth)).toEqual([300, 300, 300]);
    expect(out.width).toBe(300);
  });

  it("strips metadata (EXIF)", async () => {
    const withExif = await sharp({ create: { width: 500, height: 500, channels: 3, background: "#888" } })
      .jpeg()
      .withExif({ IFD0: { Copyright: "secret-owner" } })
      .toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();
    const out = await processImage(withExif, { maxBytes: 4_000_000 });
    for (const v of out.variants) {
      expect((await sharp(v.buffer).metadata()).exif).toBeUndefined();
      expect(v.buffer.includes(Buffer.from("secret-owner"))).toBe(false);
    }
  });

  it("rejects wrong magic bytes even with an image-looking payload", async () => {
    expect(await codeOf(processImage(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")))).toBe("UNSUPPORTED_TYPE");
    expect(await codeOf(processImage(Buffer.from("GIF89a....")))).toBe("UNSUPPORTED_TYPE");
    const png = await make(10, 10);
    png[0] = 0x00;
    expect(await codeOf(processImage(png))).toBe("UNSUPPORTED_TYPE");
  });

  it("rejects empty and oversized files", async () => {
    expect(await codeOf(processImage(Buffer.alloc(0)))).toBe("EMPTY");
    const big = await make(1200, 1200, "png");
    expect(await codeOf(processImage(big, { maxBytes: 100 }))).toBe("TOO_LARGE");
  });

  it("rejects a decompression bomb by pixel count", async () => {
    // 8000 x 8000 solid PNG compresses to a few KB but decodes to 64 megapixels.
    const bomb = await make(8000, 8000);
    expect(bomb.length).toBeLessThan(1_000_000);
    expect(await codeOf(processImage(bomb, { maxBytes: 4_000_000 }))).toBe("TOO_MANY_PIXELS");
  });

  it("reports a truncated image as corrupt", async () => {
    const png = await make(600, 600);
    const cut = png.subarray(0, Math.floor(png.length / 2));
    expect(await codeOf(processImage(cut))).toBe("CORRUPT");
  });
});

describe("detectImageType", () => {
  it("recognises JPEG, PNG and WebP only", async () => {
    expect(detectImageType(await make(8, 8, "jpeg"))).toBe("jpeg");
    expect(detectImageType(await make(8, 8, "png"))).toBe("png");
    expect(detectImageType(await make(8, 8, "webp"))).toBe("webp");
    expect(detectImageType(Buffer.from("RIFF1234WAVE"))).toBeNull();
  });
});
