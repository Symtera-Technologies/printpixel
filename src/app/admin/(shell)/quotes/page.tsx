import type { Metadata } from "next";
import Image from "next/image";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings";
import { Badge, Card, EmptyState } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { deleteQuoteAction, setQuoteAnsweredAction } from "./actions";

export const metadata: Metadata = { title: "Quotes" };

/** Enough of the answered ones to check what was said last week. */
const ANSWERED_SHOWN = 30;

export default function QuotesPage() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          Quotes
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Requests sent from the quote form on the shop. Reply by phone or
          email, then mark the request answered so nobody replies twice.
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

const SELECT = {
  id: true,
  product: true,
  quantity: true,
  city: true,
  neededBy: true,
  details: true,
  name: true,
  phone: true,
  email: true,
  answeredAt: true,
  createdAt: true,
  artwork: { select: { previewPath: true, originalName: true } },
} as const;

async function Queues() {
  await requireAdmin();

  const [settings, waiting, answered, answeredCount] = await Promise.all([
    getSettings(),
    // Longest wait first: the top of the list is who to ring next.
    prisma.quoteRequest.findMany({
      where: { answeredAt: null },
      orderBy: { createdAt: "asc" },
      select: SELECT,
    }),
    prisma.quoteRequest.findMany({
      where: { answeredAt: { not: null } },
      orderBy: { answeredAt: "desc" },
      take: ANSWERED_SHOWN,
      select: SELECT,
    }),
    prisma.quoteRequest.count({ where: { answeredAt: { not: null } } }),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <Card
        title={`Waiting for an answer (${waiting.length})`}
        description="Longest wait first."
      >
        {waiting.length === 0 ? (
          <EmptyState>Nothing waiting. Every request has an answer.</EmptyState>
        ) : (
          <QuoteList quotes={waiting} locale={settings.locale} />
        )}
      </Card>

      <Card
        title={`Answered (${answeredCount})`}
        description={
          answeredCount > ANSWERED_SHOWN
            ? `The latest ${ANSWERED_SHOWN}.`
            : "Most recent first."
        }
      >
        {answered.length === 0 ? (
          <EmptyState>No answered requests yet.</EmptyState>
        ) : (
          <QuoteList quotes={answered} locale={settings.locale} />
        )}
      </Card>
    </div>
  );
}

type Row = {
  id: string;
  product: string;
  quantity: number;
  city: string;
  neededBy: Date | null;
  details: string;
  name: string;
  phone: string;
  email: string | null;
  answeredAt: Date | null;
  createdAt: Date;
  artwork: { previewPath: string; originalName: string } | null;
};

const linkClass =
  "text-zinc-900 underline underline-offset-2 hover:no-underline dark:text-zinc-50";

function QuoteList({ quotes, locale }: { quotes: Row[]; locale: string }) {
  const when = (date: Date) =>
    date.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });

  return (
    <ul className="flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
      {quotes.map((quote) => (
        <li key={quote.id} className="flex gap-4 py-4 first:pt-0">
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
              <span className="font-medium text-zinc-900 dark:text-zinc-50">
                {quote.quantity.toLocaleString(locale)} × {quote.product}
              </span>
              <span className="text-zinc-600 dark:text-zinc-400">
                to {quote.city}
              </span>
              {quote.neededBy ? (
                <Badge tone="amber">
                  {/* A calendar day, stored at midnight UTC: read it back
                      there or it can show as the day before. */}
                  {`Needed by ${quote.neededBy.toLocaleDateString(locale, { dateStyle: "medium", timeZone: "UTC" })}`}
                </Badge>
              ) : null}
              {quote.answeredAt ? <Badge tone="green">Answered</Badge> : null}
            </div>

            {quote.details ? (
              <p className="whitespace-pre-line text-sm text-zinc-600 dark:text-zinc-400">
                {quote.details}
              </p>
            ) : null}

            <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-zinc-600 dark:text-zinc-400">
              <div className="flex gap-1.5">
                <dt>From</dt>
                <dd className="font-medium text-zinc-900 dark:text-zinc-50">
                  {quote.name}
                </dd>
              </div>
              <div className="flex gap-1.5">
                <dt>Phone</dt>
                <dd>
                  <a
                    href={`tel:${quote.phone.replace(/[^0-9+]/g, "")}`}
                    className={linkClass}
                  >
                    {quote.phone}
                  </a>
                </dd>
              </div>
              {quote.email ? (
                <div className="flex gap-1.5">
                  <dt>Email</dt>
                  <dd>
                    <a href={`mailto:${quote.email}`} className={linkClass}>
                      {quote.email}
                    </a>
                  </dd>
                </div>
              ) : null}
              <div className="flex gap-1.5">
                <dt>{quote.answeredAt ? "Answered" : "Asked"}</dt>
                <dd>{when(quote.answeredAt ?? quote.createdAt)}</dd>
              </div>
            </dl>

            <div className="flex flex-wrap gap-2">
              <form
                action={setQuoteAnsweredAction.bind(
                  null,
                  quote.id,
                  !quote.answeredAt,
                )}
              >
                <SubmitButton
                  variant={quote.answeredAt ? "secondary" : "primary"}
                  label={`${quote.answeredAt ? "Reopen" : "Mark answered"}: the request from ${quote.name}`}
                >
                  {quote.answeredAt ? "Reopen" : "Mark answered"}
                </SubmitButton>
              </form>
              <form action={deleteQuoteAction.bind(null, quote.id)}>
                <SubmitButton
                  variant="danger"
                  label={`Delete the request from ${quote.name}`}
                  confirm={`Delete the request from ${quote.name}? This cannot be undone.`}
                >
                  Delete
                </SubmitButton>
              </form>
            </div>
          </div>

          {quote.artwork ? (
            <a
              href={`/admin/quotes/${quote.id}/artwork`}
              className="flex w-24 flex-none flex-col gap-1.5 text-xs text-zinc-600 underline underline-offset-2 hover:no-underline dark:text-zinc-400"
            >
              <Image
                src={quote.artwork.previewPath}
                alt={`Artwork from ${quote.name}: ${quote.artwork.originalName}`}
                width={96}
                height={96}
                className="aspect-square w-24 bg-zinc-200 object-contain dark:bg-zinc-700"
              />
              Download original
            </a>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
