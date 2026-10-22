import { describe, expect, it } from "vitest";
import { ITEM_FULFILLMENT_STATUS, ORDER_STATUS } from "@/contracts/enums";
import type { OrderAction } from "./status-machine";
import {
  ITEM_TRANSITIONS,
  ORDER_TRANSITIONS,
  allActiveItemsArrived,
  assertItemTransition,
  assertOrderTransition,
  customerStatusView,
  nextOrderStatus,
} from "./status-machine";

const ACTIONS: OrderAction[] = [
  "confirm_quote",
  "revise_quote",
  "accept_quote",
  "expire_quote",
  "reissue_quote",
  "record_payment",
  "mark_ready",
  "complete",
  "cancel",
];

describe("order transitions", () => {
  it.each([
    ["request_submitted", "confirm_quote", "quote_confirmed"],
    ["quote_confirmed", "accept_quote", "awaiting_payment"],
    ["quote_confirmed", "revise_quote", "quote_confirmed"],
    ["quote_confirmed", "expire_quote", "quote_expired"],
    ["awaiting_payment", "revise_quote", "quote_confirmed"],
    ["awaiting_payment", "record_payment", "paid"],
    ["quote_expired", "reissue_quote", "quote_confirmed"],
    ["paid", "mark_ready", "ready"],
    ["ready", "complete", "completed"],
  ] as const)("%s --%s--> %s", (from, action, to) => {
    expect(assertOrderTransition(from, action)).toBe(to);
  });

  it("every status except completed and cancelled can be cancelled", () => {
    for (const s of ORDER_STATUS.values) {
      expect(nextOrderStatus(s, "cancel")).toBe(s === "completed" || s === "cancelled" ? null : "cancelled");
    }
  });

  it("every unlisted (status, action) pair is ILLEGAL_TRANSITION", () => {
    let illegal = 0;
    for (const s of ORDER_STATUS.values) {
      for (const a of ACTIONS) {
        if (ORDER_TRANSITIONS[s][a]) continue;
        illegal++;
        expect(() => assertOrderTransition(s, a)).toThrowError(expect.objectContaining({ code: "ILLEGAL_TRANSITION" }));
      }
    }
    expect(illegal).toBeGreaterThan(50);
  });
});

describe("item transitions", () => {
  it("every pair is legal exactly when listed", () => {
    for (const from of ITEM_FULFILLMENT_STATUS.values) {
      for (const to of ITEM_FULFILLMENT_STATUS.values) {
        const legal = ITEM_TRANSITIONS[from].includes(to);
        if (legal) expect(() => assertItemTransition(from, to)).not.toThrow();
        else expect(() => assertItemTransition(from, to)).toThrowError(expect.objectContaining({ code: "ILLEGAL_TRANSITION" }));
      }
    }
  });

  it("refunded is only reachable from cancelled", () => {
    for (const from of ITEM_FULFILLMENT_STATUS.values) {
      expect(ITEM_TRANSITIONS[from].includes("refunded")).toBe(from === "cancelled");
    }
  });
});

describe("customer status view", () => {
  it("uses the order label outside paid", () => {
    expect(customerStatusView("quote_confirmed", ["pending"])).toEqual({ displayLabel: "Quote Confirmed", progressLines: [] });
  });

  it("shows least-advanced active item and partial progress (handoff example)", () => {
    expect(customerStatusView("paid", ["at_warehouse", "at_warehouse", "seller_processing"])).toEqual({
      displayLabel: "Seller Processing",
      // All three are purchased (no line for a fully reached stage); two are at the warehouse.
      progressLines: ["2 of 3 items have arrived at the China warehouse."],
    });
  });

  it("ignores cancelled/refunded items", () => {
    expect(customerStatusView("paid", ["in_transit", "cancelled", "refunded"])).toEqual({
      displayLabel: "International Transit",
      progressLines: [],
    });
    expect(customerStatusView("paid", ["cancelled"]).displayLabel).toBe("Paid");
  });

  it("ready guard requires all active items arrived", () => {
    expect(allActiveItemsArrived(["arrived", "cancelled"])).toBe(true);
    expect(allActiveItemsArrived(["arrived", "in_transit"])).toBe(false);
    expect(allActiveItemsArrived(["cancelled"])).toBe(false);
  });
});
