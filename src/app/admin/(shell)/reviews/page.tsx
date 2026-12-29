import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { Badge, Card, EmptyState } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { deleteReviewAction, setReviewApprovalAction } from "./actions";

export const metadata: Metadata = { title: "Reviews" };

export default function ReviewsPage() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          Reviews
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Approved reviews show on the product page and in the home-page
          testimonials. Nothing appears on the storefront until you approve it.
        </p>
      </header>

      <Suspense
        fallback={
          <div className="h-64 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <Queues />
      </Suspense>
    </div>
  );
}

async function Queues() {
  await requireAdmin();

  const reviews = await prisma.review.findMany({
    orderBy: [{ isApproved: "asc" }, { createdAt: "desc" }],
    select: {
      id: true,
      authorName: true,
      rating: true,
      title: true,
      body: true,
      isApproved: true,
      createdAt: true,
      product: { select: { name: true, slug: true } },
    },
  });

  const pending = reviews.filter((review) => !review.isApproved);
  const approved = reviews.filter((review) => review.isApproved);

  return (
    <div className="flex flex-col gap-6">
      <Card
        title={`Awaiting moderation (${pending.length})`}
        description="Not visible anywhere on the storefront."
      >
        {pending.length === 0 ? (
          <EmptyState>Nothing waiting. The queue is clear.</EmptyState>
        ) : (
          <ReviewList reviews={pending} />
        )}
      </Card>

      <Card
        title={`Published (${approved.length})`}
        description="Showing on product pages and in the testimonial row."
      >
        {approved.length === 0 ? (
          <EmptyState>
            No published reviews yet, so the testimonials section hides itself.
          </EmptyState>
        ) : (
          <ReviewList reviews={approved} />
        )}
      </Card>
    </div>
  );
}

type Row = {
  id: string;
  authorName: string;
  rating: number;
  title: string | null;
  body: string;
  isApproved: boolean;
  createdAt: Date;
  product: { name: string; slug: string };
};

function ReviewList({ reviews }: { reviews: Row[] }) {
  return (
    <ul className="flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
      {reviews.map((review) => (
        <li key={review.id} className="flex flex-col gap-3 py-4 first:pt-0">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
            <span className="font-medium text-zinc-900 dark:text-zinc-50">
              {review.authorName}
            </span>
            <span className="text-amber-600" aria-label={`${review.rating} out of 5`}>
              {"★".repeat(review.rating)}
              <span className="text-zinc-300 dark:text-zinc-700">
                {"★".repeat(5 - review.rating)}
              </span>
            </span>
            <span className="text-zinc-400">on</span>
            <Link
              href={`/products/${review.product.slug}`}
              className="text-zinc-600 underline underline-offset-2 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              {review.product.name}
            </Link>
            {review.isApproved ? (
              <Badge tone="green">Published</Badge>
            ) : (
              <Badge tone="amber">Pending</Badge>
            )}
          </div>

          {review.title ? (
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-50">
              {review.title}
            </p>
          ) : null}
          <p className="whitespace-pre-line text-sm text-zinc-600 dark:text-zinc-400">
            {review.body}
          </p>

          <div className="flex gap-2">
            <form
              action={setReviewApprovalAction.bind(
                null,
                review.id,
                !review.isApproved,
              )}
            >
              <SubmitButton
                variant={review.isApproved ? "secondary" : "primary"}
                label={`${review.isApproved ? "Unpublish" : "Approve"} the review by ${review.authorName}`}
              >
                {review.isApproved ? "Unpublish" : "Approve"}
              </SubmitButton>
            </form>
            <form action={deleteReviewAction.bind(null, review.id)}>
              <SubmitButton
                variant="danger"
                label={`Delete the review by ${review.authorName}`}
                confirm={`Delete the review by ${review.authorName}? This cannot be undone.`}
              >
                Delete
              </SubmitButton>
            </form>
          </div>
        </li>
      ))}
    </ul>
  );
}
