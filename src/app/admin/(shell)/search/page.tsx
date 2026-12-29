import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth";
import { SEARCH_MIN_LENGTH, searchAdmin } from "@/lib/search";
import { Card, EmptyState, inputClass, buttonClass } from "@/components/ui/form";

export const metadata: Metadata = { title: "Search" };

type SearchParams = Promise<{ q?: string }>;

/**
 * Where the sidebar's search box lands.
 *
 * A page rather than a dropdown of suggestions. It costs one keypress more
 * and buys a result list that works with scripting off, survives a reload,
 * can be sent to a colleague, and shows every group at once instead of the
 * six rows a popover has space for.
 */
export default function AdminSearchPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          Search
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Orders, products, customers, categories, brands and pages at once. An
          order number, a surname, a phone number or a SKU will all find
          something.
        </p>
      </header>

      <Suspense
        fallback={
          <div className="h-40 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <Results searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Results({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();

  const { q = "" } = await searchParams;
  const query = q.trim();
  const groups = await searchAdmin(query);

  return (
    <div className="flex flex-col gap-6">
      <Card className="p-4">
        <form method="get" className="flex flex-wrap items-end gap-3">
          <div className="min-w-48 flex-1">
            <label
              htmlFor="q"
              className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400"
            >
              Search the whole admin
            </label>
            <input
              id="q"
              name="q"
              defaultValue={query}
              autoFocus
              placeholder="e.g. 0300, merino, ORD-260428"
              className={inputClass}
            />
          </div>
          <button type="submit" className={buttonClass}>
            Search
          </button>
        </form>
      </Card>

      {query.length < SEARCH_MIN_LENGTH ? (
        <Card>
          <EmptyState>
            {query.length === 0
              ? "Type something above."
              : `Two letters at least -- one matches most of the shop.`}
          </EmptyState>
        </Card>
      ) : groups.length === 0 ? (
        <Card>
          <EmptyState>
            {`Nothing matches "${query}". Order numbers, names, emails, phone numbers, cities, SKUs and page text are all searched.`}
          </EmptyState>
        </Card>
      ) : (
        groups.map((group) => (
          <Card key={group.label} className="p-0">
            <header className="flex items-center justify-between border-b border-zinc-200 px-4 py-2.5 dark:border-zinc-800">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                {group.label}
              </h2>
              <Link
                href={group.href}
                className="text-xs text-zinc-500 hover:underline dark:text-zinc-400"
              >
                All {group.label.toLowerCase()}
              </Link>
            </header>
            <ul>
              {group.hits.map((hit) => (
                <li
                  key={hit.href}
                  className="border-b border-zinc-100 last:border-0 dark:border-zinc-800"
                >
                  <Link
                    href={hit.href}
                    className="block px-4 py-3 transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-800"
                  >
                    <span className="block text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      {hit.title}
                    </span>
                    <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                      {hit.subtitle}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ))
      )}
    </div>
  );
}
