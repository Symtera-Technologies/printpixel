/**
 * All money in this app is an integer number of MINOR units (paise, cents).
 * Never store or compute money as a float, and never let a currency-formatted
 * string back into the database.
 */

export type Minor = number;

export function toMinor(major: number): Minor {
  return Math.round(major * 100);
}

export function toMajor(minor: Minor): number {
  return minor / 100;
}

/** Parses user input like "1,299.50" into minor units. Returns null if invalid. */
export function parseMinor(input: string): Minor | null {
  const cleaned = input.replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
}

export function formatMoney(
  minor: Minor,
  currency: string,
  locale = "en",
): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
  }).format(toMajor(minor));
}

export function lineTotal(unitPriceMinor: Minor, qty: number): Minor {
  return unitPriceMinor * qty;
}

export function sumMinor(values: Minor[]): Minor {
  return values.reduce((total, value) => total + value, 0);
}
