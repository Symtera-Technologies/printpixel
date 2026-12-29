import "server-only";
import { connection } from "next/server";
import { prisma } from "./prisma";

/**
 * How much of a thing one visitor may order, and whether the thing runs out
 * at all.
 *
 * Five knobs, in two places:
 *
 * - `Product.trackInventory`, `Product.maxPerOrder` and `Product.minOrderQty`
 *   live on the product, because "this is made to order", "two per customer"
 *   and "printed in runs of fifty" are facts about that product. They are
 *   edited in /admin/products/[id].
 * - the three `limits.*` settings are store-wide floors that apply to every
 *   product, including ones whose own `maxPerOrder` is 0.
 *
 * Every layer -- the product page's quantity input, the cart, and
 * placeOrder() -- derives its ceilings from the functions here, so the number
 * the shopper is offered is the number the order will accept. Two copies of
 * this arithmetic would eventually disagree, and the shopper would be the one
 * to find out.
 *
 * Unlike the rest of the settings, these are read UNCACHED. They are a safety
 * control: when a shop lowers a limit because something is being scalped, it
 * has to bite on the next request, not when a cacheLife window lapses. The
 * read is three rows by primary key, and it rides along in the cart's existing
 * uncached path.
 */

export type OrderLimits = {
  /** Units of one variant in one cart line. */
  maxUnitsPerLine: number;
  /** Units across the whole order, however they are spread over lines. */
  maxUnitsPerOrder: number;
  /**
   * Ceiling on an order's total, in minor units. 0 disables it.
   *
   * This exists because payment is cash on delivery: an unpaid order is the
   * shop's risk until the courier collects, and a very large one is the shape
   * a prank order takes.
   */
  maxOrderTotalMinor: number;
};

export const LIMIT_KEYS = {
  maxUnitsPerLine: "limits.maxUnitsPerLine",
  maxUnitsPerOrder: "limits.maxUnitsPerOrder",
  maxOrderTotalMinor: "limits.maxOrderTotalMinor",
} as const satisfies Record<keyof OrderLimits, string>;

/**
 * Print-shop numbers, the same ones the seed writes. A line of 500 business
 * cards or 5,000 flyers is an ordinary job, so the ceilings sit where they
 * stop a typo or a prank (a million mugs, cash on delivery) rather than where
 * they would stop a customer. A shop changes them in /admin/settings.
 */
export const LIMIT_DEFAULTS: OrderLimits = {
  maxUnitsPerLine: 10_000,
  maxUnitsPerOrder: 50_000,
  maxOrderTotalMinor: 0,
};

export async function getOrderLimits(): Promise<OrderLimits> {
  await connection();

  const rows = await prisma.setting.findMany({
    where: { key: { in: Object.values(LIMIT_KEYS) } },
    select: { key: true, value: true },
  });

  const byKey = new Map(rows.map((row) => [row.key, row.value]));
  const limits = { ...LIMIT_DEFAULTS };

  for (const [field, key] of Object.entries(LIMIT_KEYS) as [
    keyof OrderLimits,
    string,
  ][]) {
    const raw = byKey.get(key);
    if (raw === undefined) continue;

    // Settings are stored as JSON, but a hand-edited row may be a bare number.
    let parsed: unknown = raw;
    try {
      parsed = JSON.parse(raw);
    } catch {
      /* leave it as the string */
    }

    const asNumber = Number(parsed);
    // A negative or non-numeric limit would silently block every order, so a
    // bad row falls back to the default rather than being trusted.
    if (Number.isFinite(asNumber) && asNumber >= 0) {
      limits[field] = Math.trunc(asNumber);
    }
  }

  return limits;
}

/** The product-side half of a ceiling. */
export type StockRule = {
  trackInventory: boolean;
  /** 0 for "no product rule". */
  maxPerOrder: number;
  stock: number;
};

/**
 * The most of one variant that may be in one line, which is the `max` the
 * quantity input offers and the number the cart clamps to.
 *
 * Stock only takes part when the product tracks it. For an untracked product
 * the ceiling is purely a policy number, which is why it can still be bought
 * at a stock of zero.
 */
export function lineCeiling(rule: StockRule, limits: OrderLimits): number {
  const policy =
    rule.maxPerOrder > 0
      ? Math.min(rule.maxPerOrder, limits.maxUnitsPerLine)
      : limits.maxUnitsPerLine;

  if (!rule.trackInventory) return Math.max(policy, 0);
  return Math.max(Math.min(policy, rule.stock), 0);
}

/**
 * The fewest units one line of a product may carry, from
 * `Product.minOrderQty`. Anything that is not a whole number above 1 means
 * "no minimum", so a bad row sells singly rather than not at all.
 */
export function lineFloor(minOrderQty: number): number {
  return Number.isInteger(minOrderQty) && minOrderQty > 1 ? minOrderQty : 1;
}

export type SettledQty =
  | { ok: true; qty: number }
  | { ok: false; message: string };

/**
 * What a line ends up holding when somebody asks for `wanted`.
 *
 * Above the ceiling the quantity is lowered to it, as it always was: the
 * shopper asked for more than there is and gets what there is. Below the
 * minimum it is refused, not raised -- turning 3 shirts into 10 would be
 * ordering on somebody's behalf. And when the ceiling itself is under the
 * minimum (8 left of something printed in tens) no quantity satisfies both,
 * so that is refused as well, in words that say which.
 *
 * Removing a line (a quantity of 0) is the caller's business and never comes
 * through here.
 */
export function settleLineQty(
  wanted: number,
  floor: number,
  ceiling: number,
): SettledQty {
  if (ceiling < floor) {
    return {
      ok: false,
      message:
        ceiling <= 0
          ? "This item cannot be ordered right now."
          : `This item is ordered in runs of ${floor} or more, and only ${ceiling} can be ordered right now.`,
    };
  }
  if (wanted < floor) {
    return {
      ok: false,
      message: `The minimum order for this item is ${floor}.`,
    };
  }
  return { ok: true, qty: Math.min(wanted, ceiling) };
}

/** Why a line is at its ceiling, phrased for the shopper. */
export function lineCeilingReason(
  rule: StockRule,
  limits: OrderLimits,
  ceiling: number,
): string {
  if (rule.trackInventory && ceiling === rule.stock) {
    return `Only ${ceiling} left in stock.`;
  }
  if (rule.maxPerOrder > 0 && ceiling === rule.maxPerOrder) {
    return `${ceiling} of this item is the most one order may have.`;
  }
  return `${limits.maxUnitsPerLine} of one item is the most one order may have.`;
}

/**
 * Whether a whole basket is within the order-level limits.
 *
 * Returns the message to show, or null when the basket is fine. Checked when
 * the cart renders, when checkout renders, and again inside placeOrder() --
 * the last of those is the one that counts, because a form can be replayed
 * after the basket has grown in another tab.
 */
/** Just under the 2,147,483,647 an Int column holds. */
export const MAX_STORABLE_MINOR = 2_000_000_000;

export function orderLimitMessage(
  basket: { totalQty: number; totalMinor: number },
  limits: OrderLimits,
): string | null {
  if (
    limits.maxUnitsPerOrder > 0 &&
    basket.totalQty > limits.maxUnitsPerOrder
  ) {
    return `One order can hold ${limits.maxUnitsPerOrder} items, and this one has ${basket.totalQty}. Split it into two orders, or lower a quantity.`;
  }

  // Money columns are 32-bit integers of minor units, so an order has to fit
  // in one whatever the shop's own ceiling says -- 50,000 shirts would not.
  if (basket.totalMinor > MAX_STORABLE_MINOR) {
    return "This order is larger than we can take online. Please request a quote and we will arrange it.";
  }

  if (
    limits.maxOrderTotalMinor > 0 &&
    basket.totalMinor > limits.maxOrderTotalMinor
  ) {
    return "This order is above the limit we can send cash on delivery. Please split it, or get in touch and we will arrange it.";
  }

  return null;
}
