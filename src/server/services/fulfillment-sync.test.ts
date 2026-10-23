import { describe, expect, it } from "vitest";
import { deriveItemLevel, progressText } from "./fulfillment-sync";

const line = (quantity: number, status: string) => ({ quantity, status });
const unit = (status: string, haulStatus: string | null = null) => ({ status, haulStatus });

describe("deriveItemLevel", () => {
  it("stays queued until the whole quantity is covered by ordered lines", () => {
    expect(deriveItemLevel(2, [], [])).toBe("queued");
    expect(deriveItemLevel(2, [line(2, "queued")], [])).toBe("queued");
    expect(deriveItemLevel(3, [line(2, "ordered")], [])).toBe("queued");
    expect(deriveItemLevel(3, [line(2, "ordered"), line(1, "queued")], [])).toBe("queued");
  });

  it("purchased once every line is ordered; seller_processing only when all are past ordered", () => {
    expect(deriveItemLevel(3, [line(2, "ordered"), line(1, "ordered")], [])).toBe("purchased");
    expect(deriveItemLevel(3, [line(2, "seller_processing"), line(1, "ordered")], [])).toBe("purchased");
    expect(deriveItemLevel(3, [line(2, "seller_processing"), line(1, "received")], [])).toBe("seller_processing");
  });

  it("at_warehouse needs every unit landed; a QC issue still counts as landed but blocks consolidation", () => {
    const lines = [line(2, "ordered")];
    expect(deriveItemLevel(2, lines, [unit("ready"), unit("awaiting_arrival")])).toBe("purchased");
    expect(deriveItemLevel(2, lines, [unit("ready"), unit("arrived")])).toBe("at_warehouse");
    expect(deriveItemLevel(2, lines, [unit("ready"), unit("qc_issue")])).toBe("at_warehouse");
    expect(deriveItemLevel(2, lines, [unit("ready"), unit("returned")])).toBe("purchased");
    expect(deriveItemLevel(2, lines, [unit("ready"), unit("ready")])).toBe("awaiting_consolidation");
    expect(deriveItemLevel(2, lines, [unit("ready"), unit("in_haul", "draft")])).toBe("awaiting_consolidation");
  });

  it("units of a split item that are not all created yet do not advance the item past purchased", () => {
    expect(deriveItemLevel(3, [line(1, "ordered"), line(2, "ordered")], [unit("ready")])).toBe("purchased");
  });

  it("in_transit when all units are in shipped hauls, arrived when all those hauls arrived", () => {
    const lines = [line(2, "received")];
    expect(deriveItemLevel(2, lines, [unit("shipped", "shipped"), unit("in_haul", "packing")])).toBe("awaiting_consolidation");
    expect(deriveItemLevel(2, lines, [unit("shipped", "shipped"), unit("shipped", "in_transit")])).toBe("in_transit");
    expect(deriveItemLevel(2, lines, [unit("shipped", "arrived"), unit("shipped", "shipped")])).toBe("in_transit");
    expect(deriveItemLevel(2, lines, [unit("shipped", "arrived"), unit("shipped", "closed")])).toBe("arrived");
  });
});

describe("progressText", () => {
  it("uses the progress line for a partially advanced order and the label otherwise", () => {
    expect(progressText("paid", ["at_warehouse", "at_warehouse", "purchased"])).toBe("2 of 3 items have arrived at the China warehouse.");
    expect(progressText("paid", ["purchased"])).toBe("Your order is now: Purchased.");
  });
});
