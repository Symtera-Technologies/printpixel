"use server";

import { updateTag } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { recordActivity } from "@/lib/activity";
import { prisma } from "@/lib/prisma";
import { TAGS } from "@/lib/cache-tags";
import { syncProductRating } from "@/lib/rating";

/**
 * Review moderation. Nothing a customer writes reaches the storefront until an
 * admin approves it here -- an open review box on a public shop is a spam
 * funnel, and the seed ships one spam review so this queue is never empty on a
 * fresh install.
 *
 * Every action re-syncs the product's denormalised rating, because the stars on
 * a listing card are read from Product, not from the reviews.
 */

async function afterModeration(productId: string, slug: string): Promise<void> {
  await syncProductRating(prisma, productId);

  updateTag(TAGS.reviews);
  // The rating lives on Product, so the card and the product page are stale too.
  updateTag(TAGS.products);
  updateTag(TAGS.product(slug));
}

/** The review, and enough of it to say in the log which one this was. */
function findReview(id: string) {
  return prisma.review.findUnique({
    where: { id },
    select: {
      productId: true,
      authorName: true,
      rating: true,
      product: { select: { slug: true, name: true } },
    },
  });
}

export async function setReviewApprovalAction(
  id: string,
  approved: boolean,
): Promise<void> {
  const admin = await requireAdmin();

  const review = await findReview(id);
  if (!review) return;

  await prisma.review.update({
    where: { id },
    data: { isApproved: approved },
  });

  await afterModeration(review.productId, review.product.slug);
  await recordActivity({
    actor: admin,
    entity: "review",
    entityId: id,
    message: `${approved ? "Published" : "Unpublished"} ${review.authorName}'s ${review.rating}-star review of ${review.product.name}.`,
  });
}

export async function deleteReviewAction(id: string): Promise<void> {
  const admin = await requireAdmin();

  const review = await findReview(id);
  if (!review) return;

  await prisma.review.delete({ where: { id } });

  await afterModeration(review.productId, review.product.slug);
  await recordActivity({
    actor: admin,
    entity: "review",
    entityId: id,
    message: `Deleted ${review.authorName}'s ${review.rating}-star review of ${review.product.name}.`,
  });
}
