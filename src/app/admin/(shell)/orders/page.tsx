import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import {
  countOrdersByStatus,
  isOrderStatus,
  listOrdersForAdmin,
} from "@/lib/orders-admin";
import { ORDER_STATUSES, PAYMENT_STATUSES } from "@/lib/validation";
import {
  Card,
  EmptyState,
  inputClass,
  secondaryButtonClass,
} from "@/components/ui/form";
import { PaymentBadge, StatusBadge, title } from "./badges";
import { SelectAll } from "@/components/admin/bulk";
import { BulkForm } from "./bulk-forms";
import { bulkOrderAction } from "./actions";

export const metadata: Metadata = { title: "Orders" };

type SearchParams = Promise<{
  q?: string;
  status?: string;
  payment?: string;
  page?: string;
}>;

/**
 * The order queue.
 *
 * A plain GET form for the filters, like the products screen: it works with no
 * client JavaScript and every filtered view is a URL somebody can bookmark or
 * send to a colleague ("the unpaid delivered ones").
 *
 * Newest first, because this list is worked from the top: payment is cash on
 * delivery, so an order is a promise to pack something today, not a receipt
 * for money already taken.
 */
export default function OrdersPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          Orders
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Every order is cash on delivery. Confirm it, pack it, ship it, and
          record the cash when the courier hands it over.
        </p>
      </header>

      <Suspense
        fallback={
          <div className="h-28 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <Filters searchParams={searchParams} />
      </Suspense>

      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <OrderTable searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Filters({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();

  const { q = "", status = "", payment = "" } = await searchParams;
  const counts = await countOrdersByStatus();

  // The export takes the filters, not the page: whatever this screen is
  // showing, every page of it, is what the spreadsheet gets.
  const exportParams = new URLSearchParams();
  if (q) exportParams.set("q", q);
  if (status) exportParams.set("status", status);
  if (payment) exportParams.set("payment", payment);
  const exportHref = exportParams.toString()
    ? `/admin/orders/export?${exportParams}`
    : "/admin/orders/export";

  const tabs = [
    { value: "", label: "All", count: counts.all },
    ...ORDER_STATUSES.map((value) => ({
      value,
      label: title(value),
      count: counts[value],
    })),
  ];

  return (
    <Card className="flex flex-col gap-4 p-4">
      {/* The counts are the point of this row: it says what needs doing
          without anybody running a filter first. */}
      <nav className="flex flex-wrap gap-2">
        {tabs.map((tab) => {
          const params = new URLSearchParams();
          if (q) params.set("q", q);
          if (tab.value) params.set("status", tab.value);
          const href = params.toString()
            ? `/admin/orders?${params}`
            : "/admin/orders";
          const isActive = status === tab.value;

          return (
            <Link
              key={tab.label}
              href={href}
              aria-current={isActive ? "page" : undefined}
              className={
                isActive
                  ? "rounded-full bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
                  : "rounded-full border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800"
              }
            >
              {tab.label}
              <span className="ml-1.5 text-zinc-400">{tab.count}</span>
            </Link>
          );
        })}
      </nav>

      <form method="get" className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1">
          <label
            htmlFor="q"
            className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400"
          >
            Search number, name, email or phone
          </label>
          <input
            id="q"
            name="q"
            defaultValue={q}
            placeholder="e.g. ORD-260428 or a surname"
            className={inputClass}
          />
        </div>

        <div>
          <label
            htmlFor="status"
            className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400"
          >
            Status
          </label>
          <select
            id="status"
            name="status"
            defaultValue={status}
            className={inputClass}
          >
            <option value="">All</option>
            {ORDER_STATUSES.map((value) => (
              <option key={value} value={value}>
                {title(value)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="payment"
            className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400"
          >
            Payment
          </label>
          <select
            id="payment"
            name="payment"
            defaultValue={payment}
            className={inputClass}
          >
            <option value="">All</option>
            {PAYMENT_STATUSES.map((value) => (
              <option key={value} value={value}>
                {title(value)}
              </option>
            ))}
          </select>
        </div>

        <button type="submit" className={secondaryButtonClass}>
          Apply
        </button>
        <Link
          href="/admin/orders"
          className="px-1 py-2 text-sm text-zinc-500 hover:underline dark:text-zinc-400"
        >
          Reset
        </Link>
      </form>

      {/* A plain link, so it downloads with scripting off like everything
          else here. It sits outside the filter form on purpose: inside it,
          the browser would submit the filters to /admin/orders instead. */}
      <div className="flex flex-wrap items-center gap-3 border-t border-zinc-200 pt-3 dark:border-zinc-800">
        <a href={exportHref} className={secondaryButtonClass} download>
          Export CSV
        </a>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          {status || payment || q
            ? "Downloads the filtered orders, every page of them."
            : "Downloads every order, oldest first."}
        </span>
      </div>
    </Card>
  );
}

async function OrderTable({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();

  const params = await searchParams;
  const query = (params.q ?? "").trim();
  const status = isOrderStatus(params.status ?? "")
    ? (params.status as (typeof ORDER_STATUSES)[number])
    : undefined;
  const payment = PAYMENT_STATUSES.find((value) => value === params.payment);

  const [settings, page] = await Promise.all([
    getSettings(),
    listOrdersForAdmin({
      q: query,
      status,
      payment,
      page: Math.max(1, Number(params.page ?? "1") || 1),
    }),
  ]);

  if (page.total === 0) {
    return (
      <Card>
        <EmptyState>
          {query || status || payment
            ? "No orders match those filters."
            : "No orders yet. They will appear here the moment one is placed."}
        </EmptyState>
      </Card>
    );
  }

  const pageLink = (target: number) => {
    const next = new URLSearchParams();
    if (query) next.set("q", query);
    if (status) next.set("status", status);
    if (payment) next.set("payment", payment);
    if (target > 1) next.set("page", String(target));
    const suffix = next.toString();
    return suffix ? `/admin/orders?${suffix}` : "/admin/orders";
  };

  return (
    <div className="flex flex-col gap-3">
      <BulkForm action={bulkOrderAction}>
        <Card className="scroll-slim overflow-x-auto p-0">
          <table className="w-full min-w-3xl text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-left dark:border-zinc-800 dark:bg-zinc-950">
              <tr>
                <th className="w-10 px-4 py-2.5">
                  <SelectAll
                    field="numbers"
                    label="Select every order on this page"
                  />
                </th>
                <Th>Order</Th>
                <Th>Placed</Th>
                <Th>Customer</Th>
                <Th>Items</Th>
                <Th>Total</Th>
                <Th>Status</Th>
                <Th>Payment</Th>
              </tr>
            </thead>
            <tbody>
              {page.rows.map((order) => (
                <tr
                  key={order.id}
                  className="border-b border-zinc-100 last:border-0 dark:border-zinc-800"
                >
                  <td className="px-4 py-3 align-top">
                    <input
                      type="checkbox"
                      name="numbers"
                      value={order.number}
                      aria-label={`Select ${order.number}`}
                      className="size-4 rounded border-zinc-300 dark:border-zinc-700"
                    />
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      href={`/admin/orders/${order.number}`}
                      className="font-mono text-xs font-medium text-zinc-900 hover:underline dark:text-zinc-100"
                    >
                      {order.number}
                    </Link>
                    {/* Straight to the paper, without opening the order: this
                      list is worked by whoever is packing. */}
                    <Link
                      href={`/admin/orders/${order.number}/slip`}
                      className="mt-0.5 block text-xs text-zinc-500 hover:underline dark:text-zinc-400"
                    >
                      Packing slip
                    </Link>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                    {order.placedAt.toLocaleDateString(settings.locale, {
                      day: "numeric",
                      month: "short",
                    })}
                  </td>
                  <td className="px-4 py-3">
                    <span className="block text-zinc-900 dark:text-zinc-100">
                      {order.customerName}
                    </span>
                    <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                      {order.city} · {order.phone}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                    {order.itemCount}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-zinc-900 dark:text-zinc-100">
                    {formatMoney(
                      order.totalMinor,
                      settings.currency,
                      settings.locale,
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={order.status} />
                  </td>
                  <td className="px-4 py-3">
                    <PaymentBadge payment={order.paymentStatus} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </BulkForm>

      <div className="flex items-center justify-between text-sm text-zinc-500 dark:text-zinc-400">
        <span>
          {page.total} order{page.total === 1 ? "" : "s"} - page {page.page} of{" "}
          {page.pageCount}
        </span>
        <div className="flex gap-2">
          {page.page > 1 ? (
            <Link
              href={pageLink(page.page - 1)}
              className={secondaryButtonClass}
            >
              Previous
            </Link>
          ) : null}
          {page.page < page.pageCount ? (
            <Link
              href={pageLink(page.page + 1)}
              className={secondaryButtonClass}
            >
              Next
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Th({ children }: { children: string }) {
  return (
    <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
      {children}
    </th>
  );
}
