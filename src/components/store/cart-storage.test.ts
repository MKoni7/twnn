import { describe, expect, it } from "vitest";
import { addLine, cartItemCount, parseCart, parseWishlist } from "./cart-storage";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const line = (q = 1, v = 3) => ({ productId: id(1), tierId: id(2), variantId: id(v), quantity: q });
const limits = { quantityMax: 20, cartLinesMax: 2 };

describe("cart storage", () => {
  it("parses tolerant of garbage and strips extra keys (never prices)", () => {
    expect(parseCart(null)).toEqual([]);
    expect(parseCart("not json")).toEqual([]);
    expect(parseCart('{"a":1}')).toEqual([]);
    const raw = JSON.stringify([{ ...line(2), priceCents: 1 }, { productId: "x" }]);
    expect(parseCart(raw)).toEqual([line(2)]);
  });
  it("merges identical lines and clamps quantity", () => {
    const r = addLine([line(15)], line(10), limits);
    expect(r.status).toBe("updated");
    expect(r.lines).toEqual([line(20)]);
  });
  it("refuses new lines beyond the limit", () => {
    const full = [line(1, 3), line(1, 4)];
    expect(addLine(full, line(1, 5), limits).status).toBe("full");
    expect(cartItemCount(full)).toBe(2);
  });
  it("parses the wishlist as unique uuids", () => {
    expect(parseWishlist(JSON.stringify([id(1), id(1), "bad", 4]))).toEqual([id(1)]);
  });
});
