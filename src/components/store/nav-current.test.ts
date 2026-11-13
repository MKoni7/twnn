import { describe, expect, it } from "vitest";
import { isCurrent } from "./nav-current";

describe("isCurrent", () => {
  it("matches the page itself and its sub-pages", () => {
    expect(isCurrent("/shop", "/shop")).toBe(true);
    expect(isCurrent("/shop/bags", "/shop")).toBe(true);
  });

  it("does not match a different page that shares a prefix", () => {
    expect(isCurrent("/shopping", "/shop")).toBe(false);
    expect(isCurrent("/", "/shop")).toBe(false);
    expect(isCurrent("/product/x", "/shop")).toBe(false);
  });

  it("handles an unknown pathname", () => {
    expect(isCurrent(null, "/shop")).toBe(false);
  });
});
