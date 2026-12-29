import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { getOrdersForAdmin, SLIP_BATCH_LIMIT } from "@/lib/orders-admin";
import { PackingSlip } from "@/components/admin/packing-slip";
import { PrintButton } from "@/components/admin/print-button";

type Props = PageProps<"/admin/orders/slips">;

export const metadata: Metadata = {
  title: "Packing slips",
  robots: { index: false, follow: false },
};

/**
 * A morning's packing run: every ticked order's slip, one per sheet.
 *
 * The numbers arrive in the URL rather than a POST body so the batch can be
 * re-printed, bookmarked or sent to whoever is actually at the printer. They
 * are order numbers, not ids -- already public to anyone holding the receipt
 * -- and the page is behind requireAdmin() either way.
 *
 * Outside the (shell) group for the same reason the single slip is: this page
 * is a stack of paper.
 */
export default function PackingSlipsPage({ searchParams }: Props) {
  return (
    <div className="min-h-full bg-zinc-100 p-4 print:bg-white print:p-0 dark:bg-zinc-950 print:dark:bg-white">
      <style>{"@page { size: A4; margin: 12mm; }"}</style>

      <Suspense
        fallback={
          <div className="mx-auto h-[60vh] max-w-[210mm] animate-pulse rounded-lg bg-white dark:bg-zinc-900" />
        }
      >
        <Slips searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Slips({
  searchParams,
}: {
  searchParams: Props["searchParams"];
}) {
  await requireAdmin();

  const params = await searchParams;
  const raw = params.numbers;
  const asked = (Array.isArray(raw) ? raw.join(",") : (raw ?? ""))
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  // Deduplicated, because a packer ticking the same order twice should not
  // put two slips in one box, and capped, because a stray URL should not try
  // to render the whole order history as paper.
  const numbers = [...new Set(asked)].slice(0, SLIP_BATCH_LIMIT);

  const [orders, settings] = await Promise.all([
    getOrdersForAdmin(numbers),
    getSettings(),
  ]);

  // Named, not just counted: a packer who ticked six orders and got five
  // sheets needs to know which one is missing before the parcels go out.
  const found = new Set(orders.map((order) => order.number));
  const missing = numbers.filter((number) => !found.has(number));

  return (
    <>
      <div className="mx-auto mb-4 flex max-w-[210mm] flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <Link
            href="/admin/orders"
            className="text-sm text-zinc-600 underline underline-offset-2 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            &larr; Back to orders
          </Link>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            {`${orders.length} slip${orders.length === 1 ? "" : "s"}, one per sheet.`}
            {asked.length > numbers.length
              ? ` Only the first ${SLIP_BATCH_LIMIT} were taken.`
              : ""}
          </p>
          {missing.length > 0 ? (
            <p className="mt-1 text-xs text-red-600 dark:text-red-400">
              {`No such order: ${missing.join(", ")}.`}
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            Ctrl/Cmd+P prints the batch
          </span>
          <PrintButton className="inline-flex items-center justify-center rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900" />
        </div>
      </div>

      {orders.length === 0 ? (
        <p className="mx-auto max-w-[210mm] rounded-lg bg-white p-8 text-sm text-zinc-600 print:hidden">
          Nothing to print. Tick some orders in the queue and choose
          &ldquo;Packing slips&rdquo;.
        </p>
      ) : (
        orders.map((order) => (
          // One sheet each: the break is what makes this a stack rather than
          // a scroll, and the last slip must not push out a blank page.
          <div
            key={order.number}
            className="mb-4 break-after-page last:mb-0 last:break-after-auto print:mb-0"
          >
            <PackingSlip order={order} settings={settings} />
          </div>
        ))
      )}
    </>
  );
}
