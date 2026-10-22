import type { UsdQuoteToCadFn } from "@/contracts/engine";
import { assertNonNegInt, assertPositive, centsToDollars, dec, str, toCentsHalfUp } from "../money";

/** PRICING_ENGINE §1: CAD = USD x usdCadMarketRate x bankFxMultiplier (never USD x multiplier alone). */
export const usdQuoteToCad: UsdQuoteToCadFn = ({ usdCents, usdCadMarketRate, bankFxMultiplier }) => {
  assertNonNegInt(usdCents, "usdCents");
  const market = dec(usdCadMarketRate);
  const bank = dec(bankFxMultiplier);
  assertPositive(market, "usdCadMarketRate");
  assertPositive(bank, "bankFxMultiplier");
  const effective = market.times(bank);
  const usd = centsToDollars(usdCents);
  const cadExact = usd.times(effective);
  return {
    cadCents: toCentsHalfUp(cadExact),
    effectiveRate: str(effective),
    breakdown: {
      usd: str(usd),
      usdCadMarketRate: str(market),
      bankFxMultiplier: str(bank),
      effectiveRate: str(effective),
      cadExact: str(cadExact),
    },
  };
};
