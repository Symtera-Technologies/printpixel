import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { isOwner, requireAdmin } from "@/lib/auth";
import {
  getUnusedAccountStats,
  listCustomersForAdmin,
} from "@/lib/customers-admin";
import {
  Badge,
  Card,
  EmptyState,
  inputClass,
  secondaryButtonClass,
} from "@/components/ui/form";
import { AccountSweepForm } from "./account-sweep-form";
import { sweepUnusedAccountsAction } from "./actions";

export const metadata: Metadata = { title: "Customers" };

type SearchParams = Promise<{ q?: string; page?: string }>;

/**
 * Member accounts.
 *
 * A plain GET form for the search, like every other list in this admin: it
 * works with no client JavaScript, and a filtered view is a URL somebody can
 * send to a colleague.
 *
 * Most orders have no account behind them and never will -- the shop sells to
 * guests and that is the point of it -- so this list is short by design. It
 * exists for the telephone call, not for marketing: there is no export, no
 * segment and no mailing list here.
 */
export default function CustomersPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          Customers
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          People who made an account so they could follow their orders. Ordering
          never required one, so most orders will not be here.
        </p>
      </header>

      <Suspense
        fallback={
          <div className="h-16 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <Filters searchParams={searchParams} />
      </Suspense>

      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <CustomerTable searchParams={searchParams} />
      </Suspense>

      <Suspense fallback={null}>
        <Housekeeping />
      </Suspense>
    </div>
  );
}

/**
 * Sign-ups that never became customers.
 *
 * Here rather than on the dashboard because it belongs with the list it
 * prunes, and because it is far less routine than the cart sweep: carts
 * accumulate by the hour, accounts only when somebody chose to make one.
 *
 * It exists because registering is one unauthenticated POST and the row it
 * leaves behind holds its email address reserved indefinitely -- so without a
 * way back, a script's leftovers are permanent and so is their claim on those
 * addresses.
 */
async function Housekeeping() {
  await requireAdmin();

  const [stats, owner] = await Promise.all([
    getUnusedAccountStats(SWEEP_DAYS),
    isOwner(),
  ]);

  // Nothing to prune and nothing to explain.
  if (stats.total === 0) return null;

  return (
    <Card
      title="Housekeeping"
      description="An account with no orders holds its email address reserved, which means nobody can sign up with that address again until the row is gone."
    >
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        {`${stats.total} account${stats.total === 1 ? "" : "s"}, ` +
          `${stats.stale} of them with no orders and older than ${SWEEP_DAYS} days.`}
      </p>

      <div className="mt-4 border-t border-zinc-200 pt-4 dark:border-zinc-800">
        {owner ? (
          <AccountSweepForm
            action={sweepUnusedAccountsAction}
            defaultDays={SWEEP_DAYS}
            stale={stats.stale}
          />
        ) : (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Clearing unused accounts is limited to owner accounts.
          </p>
        )}
      </div>
    </Card>
  );
}

/** The threshold the screen opens on. Chosen the way the cart sweep's was:
 *  long enough that a quiet shopper is not mistaken for a script. */
const SWEEP_DAYS = 90;

async function Filters({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();
  const { q = "" } = await searchParams;

  return (
    <Card className="p-4">
      <form method="get" className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <label
            htmlFor="q"
            className="text-xs font-medium text-zinc-500 dark:text-zinc-400"
          >
            Search
          </label>
          <input
            id="q"
            name="q"
            type="search"
            defaultValue={q}
            placeholder="Name, email or phone"
            className={inputClass}
          />
        </div>
        <button type="submit" className={secondaryButtonClass}>
          Search
        </button>
      </form>

      {/* A plain link, outside the form on purpose: inside it, the browser
          would submit the search to /admin/customers instead. */}
      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-zinc-200 pt-3 dark:border-zinc-800">
        <a
          href={
            q
              ? `/admin/customers/export?q=${encodeURIComponent(q)}`
              : "/admin/customers/export"
          }
          className={secondaryButtonClass}
          download
        >
          Export CSV
        </a>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          {q
            ? "Downloads the accounts matching this search, with what each has spent."
            : "Downloads every account, with what each has spent."}
        </span>
      </div>
    </Card>
  );
}

async function CustomerTable({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();

  const { q = "", page = "1" } = await searchParams;
  const parsed = Number.parseInt(page, 10);

  const result = await listCustomersForAdmin({
    q: q || undefined,
    page: Number.isFinite(parsed) ? parsed : 1,
  });

  if (result.rows.length === 0) {
    return (
      <Card>
        <EmptyState>
          {q
            ? `No account matches "${q}".`
            : "Nobody has made an account yet. Orders still arrive without one."}
        </EmptyState>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Card className="overflow-hidden p-0">
        {/* `.scroll-slim`, not `.scroll-none`: a table can genuinely be wider
            than the screen, and the bar is what says so. */}
        <div className="scroll-slim overflow-x-auto">
          <table className="w-full min-w-3xl text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-left dark:border-zinc-800 dark:bg-zinc-950">
              <tr>
                <Th>Name</Th>
                <Th>Email</Th>
                <Th>Orders</Th>
                <Th>Joined</Th>
                <Th>Last signed in</Th>
                <Th>Account</Th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map((customer) => (
                <tr
                  key={customer.id}
                  className="border-b border-zinc-100 last:border-0 dark:border-zinc-800"
                >
                  <td className="px-4 py-3">
                    <Link
                      href={`/admin/customers/${customer.id}`}
                      className="font-medium text-zinc-900 hover:underline dark:text-zinc-100"
                    >
                      {customer.name}
                    </Link>
                    {customer.phone ? (
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        {customer.phone}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                    {customer.email}
                  </td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                    {customer.orderCount}
                  </td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                    {customer.createdAt.toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                    {customer.lastLoginAt
                      ? customer.lastLoginAt.toLocaleDateString()
                      : "Never"}
                  </td>
                  <td className="px-4 py-3">
                    {customer.isActive ? (
                      <Badge tone="green">Open</Badge>
                    ) : (
                      <Badge tone="red">Closed</Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {result.pageCount > 1 ? (
        <nav
          aria-label="Pagination"
          className="flex items-center gap-2 text-sm"
        >
          {Array.from(
            { length: result.pageCount },
            (_, index) => index + 1,
          ).map((number) => {
            const params = new URLSearchParams();
            if (q) params.set("q", q);
            if (number > 1) params.set("page", String(number));
            const href = params.toString()
              ? `/admin/customers?${params}`
              : "/admin/customers";

            return number === result.page ? (
              <span
                key={number}
                aria-current="page"
                className="rounded-md border border-zinc-900 bg-zinc-900 px-2.5 py-1 font-medium text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
              >
                {number}
              </span>
            ) : (
              <Link
                key={number}
                href={href}
                className="rounded-md border border-zinc-200 px-2.5 py-1 text-zinc-600 hover:border-zinc-400 dark:border-zinc-800 dark:text-zinc-400"
              >
                {number}
              </Link>
            );
          })}
        </nav>
      ) : null}

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        {result.total} account{result.total === 1 ? "" : "s"}.
      </p>
    </div>
  );
}

function Th({ children }: { children: React.ReactNode }) {
  return (
    <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
      {children}
    </th>
  );
}
