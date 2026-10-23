import { describe, expect, it } from "vitest";
import { cadenceNote } from "./batches-admin";
import { perKg } from "./hauls-admin";

describe("cadenceNote", () => {
  it("compares an unfinished batch's age with the 7 to 14 day rhythm", () => {
    expect(cadenceNote("open", 3)).toBe("early");
    expect(cadenceNote("open", 7)).toBe("on_cadence");
    expect(cadenceNote("purchasing", 14)).toBe("on_cadence");
    expect(cadenceNote("open", 15)).toBe("overdue");
  });
  it("has no cadence note once purchased or closed", () => {
    expect(cadenceNote("purchased", 30)).toBeNull();
    expect(cadenceNote("closed", 30)).toBeNull();
  });
});

describe("perKg (display reference)", () => {
  it("matches the handoff per-kg figures", () => {
    expect(perKg(45200, 4400)).toBe("102.73"); // haul 2, CNY per kg of final weight
    expect(perKg(37600, 3145)).toBe("119.55"); // haul 3
    expect(perKg(2464 * 3 + 1, 3000)).toBe("24.64");
  });
  it("is null without a cost or weight", () => {
    expect(perKg(null, 4400)).toBeNull();
    expect(perKg(45200, null)).toBeNull();
    expect(perKg(45200, 0)).toBeNull();
  });
});
