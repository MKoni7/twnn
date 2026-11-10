import { describe, expect, it } from "vitest";
import { ANALYTICS_EVENTS } from "./analytics";
import { ANALYTICS_EVENT_KEYS } from "./analytics-keys";

describe("ANALYTICS_EVENT_KEYS", () => {
  it("lists exactly the events and schema keys of ANALYTICS_EVENTS", () => {
    expect(Object.keys(ANALYTICS_EVENT_KEYS).sort()).toEqual(Object.keys(ANALYTICS_EVENTS).sort());
    for (const [name, schema] of Object.entries(ANALYTICS_EVENTS)) {
      expect([...ANALYTICS_EVENT_KEYS[name as keyof typeof ANALYTICS_EVENT_KEYS]].sort(), name).toEqual(Object.keys(schema.shape).sort());
    }
  });
});
