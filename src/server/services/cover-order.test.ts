import { describe, expect, it } from "vitest";
import { coverOrder, leadTierOrder } from "./cover-order";

const imgs = [
  { id: "a1", tierId: "A" },
  { id: "a2", tierId: "A" },
  { id: "b1", tierId: "B" },
  { id: "b2", tierId: "B" },
  { id: "b3", tierId: "B" },
  { id: "n1", tierId: null },
];

describe("coverOrder", () => {
  it("product scope puts the photo first overall", () => {
    expect(coverOrder(imgs, "b3", "product")).toEqual(["b3", "a1", "a2", "b1", "b2", "n1"]);
  });
  it("tier scope makes the photo its colour's first, leaving the overall cover alone", () => {
    expect(coverOrder(imgs, "b3", "tier")).toEqual(["a1", "a2", "b3", "b1", "b2", "n1"]);
  });
  it("tier scope on the leading colour changes the overall cover too", () => {
    expect(coverOrder(imgs, "a2", "tier")).toEqual(["a2", "a1", "b1", "b2", "b3", "n1"]);
  });
  it("a photo without a colour behaves as product scope", () => {
    expect(coverOrder(imgs, "n1", "tier")).toEqual(["n1", "a1", "a2", "b1", "b2", "b3"]);
  });
  it("already first: unchanged; unknown id: unchanged", () => {
    expect(coverOrder(imgs, "b1", "tier")).toEqual(imgs.map((i) => i.id));
    expect(coverOrder(imgs, "zz", "product")).toEqual(imgs.map((i) => i.id));
  });
});

describe("leadTierOrder", () => {
  it("moves the tier first and keeps the others in order", () => {
    expect(leadTierOrder(["A", "B", "C"], "C")).toEqual(["C", "A", "B"]);
    expect(leadTierOrder(["A", "B"], "Z")).toEqual(["A", "B"]);
  });
});
