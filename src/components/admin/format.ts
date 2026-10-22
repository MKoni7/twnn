/** Display helpers for admin screens. Money is always labelled with its currency. */
export const cad = (cents: number | null | undefined): string =>
  cents == null ? "-" : `CAD ${(cents / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const cny = (fen: number | null | undefined): string =>
  fen == null ? "-" : `CNY ${(fen / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** "12.50" for form fields. */
export const amountText = (minor: number | null | undefined): string => (minor == null ? "" : (minor / 100).toFixed(2));

export const dateTime = (d: Date | string | null | undefined): string =>
  d ? new Date(d).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" }) : "-";
