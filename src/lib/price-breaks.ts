/**
 * Bulk pricing: the more of a product in one order, the less each unit costs.
 *
 * A break is a percentage off at a quantity ("50 or more: 10% off"), set per
 * product on its Variants tab. The cart is where it is applied, and it counts
 * every line of the product together -- fifty shirts across four sizes are one
 * run of fifty. The product page shows the same arithmetic for the quantity
 * being typed.
 *
 * No imports, on purpose: the product page's client form reads this file too.
 */

export type PriceBreak = { minQty: number; percentOff: number };

/** The break a quantity has earned: the highest threshold it reaches. */
export function breakFor(qty: number, breaks: PriceBreak[]): PriceBreak | null {
  let earned: PriceBreak | null = null;
  for (const step of breaks) {
    if (qty >= step.minQty && (!earned || step.minQty > earned.minQty)) {
      earned = step;
    }
  }
  return earned;
}

/** A unit price with a break taken off, to the nearest minor unit. */
export function priceAfter(priceMinor: number, step: PriceBreak | null): number {
  return step
    ? Math.round((priceMinor * (100 - step.percentOff)) / 100)
    : priceMinor;
}
