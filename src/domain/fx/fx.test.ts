import { describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import { rate, cents } from "@/contracts/money";
import { DEFAULT_SETTINGS } from "@/contracts/settings";
import { FX_OBSERVATIONS, USD_QUOTE } from "../../../tests/fixtures/handoff-examples";
import { usdQuoteToCad } from "./fx";

const input = {
  usdCents: cents(USD_QUOTE.usdCents),
  usdCadMarketRate: rate(DEFAULT_SETTINGS.fx.usdCadMarketRate),
  bankFxMultiplier: rate(DEFAULT_SETTINGS.fx.bankFxMultiplier),
};

describe("handoff FX reference observations (§18-19)", () => {
  for (const o of FX_OBSERVATIONS) {
    it(`${o.cad}/${o.cny} CAD per CNY = ${o.expected5dp}`, () => {
      expect(new Decimal(o.cad).div(o.cny).toDecimalPlaces(5, Decimal.ROUND_HALF_UP).toFixed(5)).toBe(o.expected5dp);
    });
  }
});

describe("usdQuoteToCad", () => {
  it("handoff: USD 100 x 1.3857 x 1.0388 = $143.95", () => {
    const r = usdQuoteToCad(input);
    expect(r.cadCents).toBe(USD_QUOTE.expectedCadCents);
    expect(r.effectiveRate).toBe(USD_QUOTE.expectedEffectiveRate);
    expect(r.breakdown.cadExact).toBe("143.946516");
    expect(r.breakdown.usd).toBe("100");
    expect(r.breakdown.usdCadMarketRate).toBe("1.3857");
    expect(r.breakdown.bankFxMultiplier).toBe("1.0388");
  });
  it("is never USD x 1.0388 alone", () => {
    const r = usdQuoteToCad(input);
    expect(r.cadCents).not.toBe(USD_QUOTE.wrongMultiplierOnlyCents);
    expect(new Decimal(input.usdCents).times(input.bankFxMultiplier).toDecimalPlaces(0).toNumber()).toBe(
      USD_QUOTE.wrongMultiplierOnlyCents,
    );
  });
  it("rounds half-up to cents", () => {
    // 0.01 USD x 1.5 x 1 = 0.015 CAD -> 2 cents
    expect(usdQuoteToCad({ usdCents: cents(1), usdCadMarketRate: rate("1.5"), bankFxMultiplier: rate("1") }).cadCents).toBe(2);
    expect(usdQuoteToCad({ usdCents: cents(1), usdCadMarketRate: rate("1.4"), bankFxMultiplier: rate("1") }).cadCents).toBe(1);
  });
  it("zero USD is zero CAD", () => {
    expect(usdQuoteToCad({ ...input, usdCents: cents(0) }).cadCents).toBe(0);
  });
  it("rejects negative amounts and non-positive rates", () => {
    expect(() => usdQuoteToCad({ ...input, usdCents: cents(-1) })).toThrow(/usdCents/);
    expect(() => usdQuoteToCad({ ...input, usdCadMarketRate: rate("0") })).toThrow(/usdCadMarketRate/);
    expect(() => usdQuoteToCad({ ...input, bankFxMultiplier: rate("-1") })).toThrow(/bankFxMultiplier/);
  });
});
