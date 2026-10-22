import { describe, expect, it } from "vitest";
import * as domain from "./index";

describe("domain barrel", () => {
  it("exports every engine function", () => {
    for (const name of [
      "acquisitionCost",
      "minimumProfit",
      "roundSellingPrice",
      "recommendedPrice",
      "evaluateOverride",
      "savingsIndicator",
      "allocateDomesticFreight",
      "usdQuoteToCad",
      "resolveUnitWeight",
      "standardLogisticsEstimate",
      "standaloneEstimate",
      "priorityShippingCharge",
      "volumetricWeight",
      "haulFinalFreight",
      "allocateHaulCosts",
      "expectedProfit",
      "actualProfit",
      "largestRemainder",
    ]) {
      expect(typeof (domain as Record<string, unknown>)[name], name).toBe("function");
    }
  });
});
