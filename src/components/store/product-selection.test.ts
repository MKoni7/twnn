import { describe, expect, it } from "vitest";
import type { PublicImage, PublicTier, PublicVariant } from "@/contracts/public";
import { filterImages, optionAvailability, resolveVariant, selectableTiers } from "./product-selection";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const tier = (n: number, isCustomerFacing: boolean): PublicTier => ({ id: id(n), code: `t${n}`, displayName: `T${n}`, description: null, isCustomerFacing, priceCents: (1000 * n) as PublicTier["priceCents"] });
const variant = (n: number, size: string | null, colour: string | null, availability: PublicVariant["availability"]): PublicVariant => ({ id: id(n), size, colour, availability });
const image = (key: string, tierId: string | null, colour: string | null): PublicImage => ({ key, alt: key, width: 10, height: 10, tierId, colour });

describe("selectableTiers", () => {
  it("hides the selector for a single hidden default tier", () => {
    expect(selectableTiers([tier(1, false)])).toEqual({ tiers: [tier(1, false)], showSelector: false });
  });
  it("shows the selector for several customer-facing tiers", () => {
    const r = selectableTiers([tier(1, true), tier(2, true), tier(3, false)]);
    expect(r.showSelector).toBe(true);
    expect(r.tiers).toHaveLength(2);
  });
});

describe("variants", () => {
  const vs = [variant(1, "M", "Black", "available"), variant(2, "L", "Black", "unavailable"), variant(3, "L", "White", "check_availability")];
  it("resolves complete selections only", () => {
    expect(resolveVariant(vs, ["M", "L"], ["Black", "White"], "M", null)).toBeUndefined();
    expect(resolveVariant(vs, ["M", "L"], ["Black", "White"], "L", "White")?.id).toBe(id(3));
  });
  it("resolves products without options", () => {
    expect(resolveVariant([variant(9, null, null, "available")], [], [], null, null)?.id).toBe(id(9));
  });
  it("ranks option availability against the other axis", () => {
    expect(optionAvailability(vs, "size", "L", "Black")).toBe("unavailable");
    expect(optionAvailability(vs, "size", "L", null)).toBe("check_availability");
    expect(optionAvailability(vs, "colour", "Black", null)).toBe("available");
  });
});

describe("filterImages", () => {
  const imgs = [image("a", null, null), image("b", id(1), "Black"), image("c", id(2), "White")];
  it("filters by tier and colour, untagged always apply", () => {
    expect(filterImages(imgs, id(1), "Black").map((i) => i.key)).toEqual(["b", "a"]);
  });
  it("falls back to all images when nothing matches", () => {
    expect(filterImages([image("z", id(2), "Red")], id(1), "Blue")).toHaveLength(1);
  });
});
