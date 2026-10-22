import { describe, expect, it } from "vitest";
import { fitWithin, formatBytes, isAcceptedType } from "./image-prep";

describe("fitWithin", () => {
  it("keeps images already within the limit", () => {
    expect(fitWithin(1200, 800)).toEqual({ width: 1200, height: 800 });
  });
  it("scales landscape and portrait by the longest side", () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 2000, height: 1500 });
    expect(fitWithin(3000, 6000)).toEqual({ width: 1000, height: 2000 });
  });
  it("never produces a zero dimension", () => {
    expect(fitWithin(10000, 1)).toEqual({ width: 2000, height: 1 });
  });
  it("respects a custom limit", () => {
    expect(fitWithin(1000, 500, 250)).toEqual({ width: 250, height: 125 });
  });
});

describe("isAcceptedType", () => {
  it("accepts jpeg, png and webp only", () => {
    expect(isAcceptedType("image/jpeg")).toBe(true);
    expect(isAcceptedType("image/png")).toBe(true);
    expect(isAcceptedType("image/webp")).toBe(true);
    expect(isAcceptedType("image/gif")).toBe(false);
    expect(isAcceptedType("image/svg+xml")).toBe(false);
  });
});

describe("formatBytes", () => {
  it("formats sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(3.2 * 1024 * 1024)).toBe("3.2 MB");
  });
});
