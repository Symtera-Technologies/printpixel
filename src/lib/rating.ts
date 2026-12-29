import type { PrismaClient } from "@/generated/prisma/client";

/**
 * Recomputes Product.ratingSum / ratingCount from the approved reviews.
 *
 * Deliberately a full recount rather than an increment: approving, editing,
 * unapproving and deleting a review would each need their own delta, and one
 * missed path leaves a product permanently showing the wrong average. Counting
 * from scratch cannot drift, and it runs on an admin moderation click, not on a
 * storefront request.
 *
 * Not `server-only`, so the seed can import it -- same reasoning as rollup.ts.
 */
export async function syncProductRating(
  client: Pick<PrismaClient, "review" | "product">,
  productId: string,
): Promise<void> {
  const approved = await client.review.aggregate({
    where: { productId, isApproved: true },
    _sum: { rating: true },
    _count: { _all: true },
  });

  await client.product.update({
    where: { id: productId },
    data: {
      ratingSum: approved._sum.rating ?? 0,
      ratingCount: approved._count._all,
    },
  });
}

/** Rounded to one decimal, or null when nothing has been reviewed. */
export function averageRating(sum: number, count: number): number | null {
  if (count <= 0) return null;
  return Math.round((sum / count) * 10) / 10;
}
