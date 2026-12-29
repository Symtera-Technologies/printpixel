import "server-only";
import { connection } from "next/server";
import { sweepOrphanArtwork } from "./artwork";
import { prisma } from "./prisma";

/**
 * Housekeeping for guest carts.
 *
 * A cart is created the first time anybody puts something in one -- there are
 * no customer accounts -- so the table only grows: every crawler, every
 * abandoned browse, every harness run leaves a row. None of it is wrong, and
 * none of it is useful after a month.
 *
 * Uncached, with `await connection()`, like every other admin read.
 */

export type CartStats = {
  total: number;
  empty: number;
  /** What a sweep at this threshold would remove, in each of its two modes. */
  staleEmpty: number;
  stale: number;
};

/**
 * "Stale" means nothing has happened to the cart since the cutoff.
 *
 * Both halves matter: `Cart.updatedAt` is effectively the creation time
 * (nothing writes the cart row once it exists -- the items are their own
 * rows), so a cart with a recently added item is live however old the cart
 * is. `CartItem.addedAt` is stamped on insert, so a shopper who spent an hour
 * only changing quantities could still look quiet; at a threshold measured in
 * weeks that does not matter.
 */
function staleWhere(cutoff: Date, includeFilled: boolean) {
  return {
    updatedAt: { lt: cutoff },
    items: includeFilled
      ? { none: { addedAt: { gte: cutoff } } }
      : { none: {} },
  };
}

function cutoffFor(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

export async function getCartStats(days: number): Promise<CartStats> {
  await connection();

  const cutoff = cutoffFor(days);
  const [total, empty, staleEmpty, stale] = await Promise.all([
    prisma.cart.count(),
    prisma.cart.count({ where: { items: { none: {} } } }),
    prisma.cart.count({ where: staleWhere(cutoff, false) }),
    prisma.cart.count({ where: staleWhere(cutoff, true) }),
  ]);

  return { total, empty, staleEmpty, stale };
}

/**
 * Deletes the quiet carts. The items go with them: the foreign key cascades.
 *
 * `includeFilled` is the whole risk of this screen. Left off, it only removes
 * carts with nothing in them, which no shopper can miss. Turned on, it also
 * removes baskets somebody left full -- recoverable for the shop, but that
 * person's basket is gone when they come back, which is why it is off by
 * default and why this is an owner's call.
 *
 * Artwork is cleared in the same pass. A cart line's prints go with it on the
 * cascade, but the upload they pointed at is its own row with two files on
 * disk, and nothing else ever removes it -- not this sweep's carts, and not a
 * line the shopper took out themselves. So after the carts are gone, every
 * upload that no cart line and no order points at goes too. Artwork on an
 * order is never touched: see sweepOrphanArtwork in lib/artwork.ts.
 */
export async function sweepCarts(
  days: number,
  includeFilled: boolean,
): Promise<{ deleted: number; artworkRemoved: number }> {
  await connection();

  const { count } = await prisma.cart.deleteMany({
    where: staleWhere(cutoffFor(days), includeFilled),
  });
  return { deleted: count, artworkRemoved: await sweepOrphanArtwork() };
}
