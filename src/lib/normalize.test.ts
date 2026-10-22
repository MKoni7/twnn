import { describe, expect, it } from "vitest";
import { normalizeEmail, normalizePhoneE164 } from "./normalize";

describe("normalizeEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail("  Jane.Doe@Example.COM ")).toBe("jane.doe@example.com");
  });
});

describe("normalizePhoneE164", () => {
  it.each([
    ["(416) 555-0199", "+14165550199"],
    ["416-555-0199", "+14165550199"],
    ["416.555.0199", "+14165550199"],
    ["4165550199", "+14165550199"],
    ["1 416 555 0199", "+14165550199"],
    ["+1 (416) 555-0199", "+14165550199"],
    ["+44 20 7946 0958", "+442079460958"],
    ["0044 20 7946 0958", "+442079460958"],
    ["+86 138 0013 8000", "+8613800138000"],
  ])("normalizes %s", (input, expected) => {
    expect(normalizePhoneE164(input)).toBe(expected);
  });

  it.each([
    "555-0199", // local number without area code
    "123456", // too short
    "014165550199", // NANP can't start with 0
    "(116) 555-0199", // area code starts with 1
    "(416) 155-0199", // exchange starts with 1
    "+0123456789", // E.164 can't start with 0
    "+12345", // too short for international
    "+1234567890123456", // too long
    "abc",
    "",
    "416-555-0199 ext 4",
  ])("rejects %s", (input) => {
    expect(normalizePhoneE164(input)).toBeNull();
  });

  it("maps equivalent spellings to the same key", () => {
    expect(normalizePhoneE164("+1 416 555 0199")).toBe(normalizePhoneE164("(416) 555-0199"));
  });
});
