import { describe, expect, it } from "vitest";
import { SettingsSchema, DEFAULT_SETTINGS } from "@/contracts/settings";
import { settingsFromForm, settingsToFormEntries } from "./settings-form";

const formOf = (entries: [string, string][]) => {
  const fd = new FormData();
  for (const [k, v] of entries) fd.append(k, v);
  return fd;
};

describe("settings form mapping", () => {
  it("round-trips the default settings exactly", () => {
    const parsed = SettingsSchema.parse(settingsFromForm(formOf(settingsToFormEntries(DEFAULT_SETTINGS))));
    expect(parsed).toEqual(DEFAULT_SETTINGS);
  });

  it("ignores blank repeating rows and rejects non-numeric input via the schema", () => {
    const entries = settingsToFormEntries(DEFAULT_SETTINGS).filter(([k]) => k !== "fx.internalCnyToCad");
    entries.push(["pricing.tier.9.fromCad", ""], ["pricing.tier.9.profitCad", ""], ["shipping.weight.9.key", ""], ["shipping.weight.9.value", ""]);
    entries.push(["fx.internalCnyToCad", "abc"]);
    const result = SettingsSchema.safeParse(settingsFromForm(formOf(entries)));
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues.map((i) => i.path.join("."))).toEqual(["fx.internalCnyToCad"]);
  });

  it("reports missing required fields", () => {
    const result = SettingsSchema.safeParse(settingsFromForm(new FormData()));
    expect(result.success).toBe(false);
  });
});
