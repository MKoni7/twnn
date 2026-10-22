import { describe, expect, it } from "vitest";
import { formatMoney } from "./format";

describe("formatMoney", () => {
  it("omits cents for whole dollars", () => {
    expect(formatMoney(4000)).toBe("$40");
    expect(formatMoney(0)).toBe("$0");
  });
  it("shows two decimals otherwise", () => {
    expect(formatMoney(4050)).toBe("$40.50");
    expect(formatMoney(1999)).toBe("$19.99");
  });
});
