const WHOLE = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });
const FRACTION = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Display only: server-supplied integer cents to "$40" when whole dollars, "$40.50" otherwise (CAD). */
export function formatMoney(cents: number): string {
  return cents % 100 === 0 ? WHOLE.format(cents / 100) : FRACTION.format(cents / 100);
}

export const AUDIENCE_LABEL = { men: "Men", women: "Women", unisex: "Unisex" } as const;
