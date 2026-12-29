import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import { Card } from "@/components/ui/form";
import { BarList, TrendLine } from "@/components/admin/charts";
import { AdminTabs } from "@/components/admin/tabs";
import {
  RANGE_PRESETS,
  resolveRange,
  type ReportRange,
} from "@/lib/report-range";
import {
  cashPosition,
  customerSplit,
  neverSold,
  ordersByCity,
  ordersByStatus,
  revenueTrend,
  salesByBrand,
  salesByCategory,
  salesSummary,
  stockSummary,
  topCustomers,
  topProducts,
} from "@/lib/reports";

export const metadata = { title: "Reports" };

const PRESET_LABELS: Record<string, string> = {
  "7d": "7 days",
  "30d": "30 days",
  "90d": "90 days",
  "12m": "12 months",
  month: "This month",
  "last-month": "Last month",
  year: "This year",
  all: "All time",
};

/**
 * Every report on one page, each section streaming on its own.
 *
 * One page rather than a route per report: the sections share a date range and
 * most of them are a heading plus one chart, so splitting them up would have
 * been five copies of the same shell. Each section is its own <Suspense>, so a
 * slow query delays its own card and nothing else.
 */
type SearchParams = Promise<{ range?: string; from?: string; to?: string }>;

export default function ReportsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
        Reports
      </h1>
      <Suspense fallback={<BodySkeleton />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function BodySkeleton() {
  return (
    <div className="mt-6">
      <Loading title="Sales" />
    </div>
  );
}

/**
 * Everything that depends on the request.
 *
 * Split out so the heading above can still be prerendered: with Cache
 * Components, `connection()` has to sit under a Suspense boundary or the whole
 * route stops being instant to navigate to.
 */
async function Body({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();
  await connection();

  // The clock is read once, here, and passed down: two sections resolving
  // "today" a millisecond apart either side of midnight would disagree.
  const range = resolveRange(await searchParams, new Date());

  return (
    <>
      <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
        {range.label}, measured on the day an order was placed. Cancelled orders
        are left out of every money figure and counted on their own.
      </p>

      <nav
        aria-label="Date range"
        className="mt-4 flex flex-wrap gap-1.5 border-b border-zinc-200 pb-4 dark:border-zinc-800"
      >
        {RANGE_PRESETS.map((preset) => {
          const active = range.preset === preset;
          return (
            <Link
              key={preset}
              href={`/admin/reports?range=${preset}`}
              aria-current={active ? "page" : undefined}
              className={
                active
                  ? "rounded-md bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
                  : "rounded-md px-2.5 py-1.5 text-xs text-zinc-600 transition-colors hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
              }
            >
              {PRESET_LABELS[preset]}
            </Link>
          );
        })}
      </nav>

      <div className="mt-6">
        <AdminTabs
          tabs={[
            {
              id: "sales",
              label: "Sales",
              content: (
                <Suspense fallback={<Loading title="Sales" />}>
                  <Section
                    title="Sales"
                    render={() => SalesSection({ range })}
                  />
                </Suspense>
              ),
            },
            {
              id: "cash",
              label: "Cash and delivery",
              content: (
                <Suspense fallback={<Loading title="Cash and delivery" />}>
                  <Section
                    title="Cash and delivery"
                    render={() => CashSection({ range })}
                  />
                </Suspense>
              ),
            },
            {
              id: "products",
              label: "Products",
              content: (
                <Suspense fallback={<Loading title="Products" />}>
                  <Section
                    title="Products"
                    render={() => ProductsSection({ range })}
                  />
                </Suspense>
              ),
            },
            {
              id: "customers",
              label: "Customers",
              content: (
                <Suspense fallback={<Loading title="Customers" />}>
                  <Section
                    title="Customers"
                    render={() => CustomersSection({ range })}
                  />
                </Suspense>
              ),
            },
            {
              id: "stock",
              label: "Stock",
              content: (
                <Suspense fallback={<Loading title="Stock" />}>
                  <Section
                    title="Stock"
                    render={() => StockSection({ range })}
                  />
                </Suspense>
              ),
            },
          ]}
        />
      </div>
    </>
  );
}

/**
 * Renders one report section, or the reason it could not be rendered.
 *
 * Eleven queries feed this page and the admin has no error boundary, so a
 * single failing one used to take the whole page down to grey skeletons that
 * never resolved and never said why -- which is exactly the shape of a server
 * running code whose migration has not been applied. The section is called as
 * a function rather than mounted as an element because a parent cannot catch
 * what React renders on its behalf. The message reaches signed-in admins only.
 */
async function Section({
  title,
  render,
}: {
  title: string;
  render: () => Promise<React.ReactNode>;
}) {
  try {
    return await render();
  } catch (error) {
    return (
      <Card title={title}>
        <p className="text-sm font-medium text-red-600 dark:text-red-400">
          This section could not be loaded.
        </p>
        <pre className="mt-2 overflow-x-auto rounded-lg bg-zinc-100 p-3 text-xs text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
          {error instanceof Error ? error.message : String(error)}
        </pre>
        <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
          An unknown column means the database is behind the code: run{" "}
          <code>npm run db:deploy</code> on the server, then reload.
        </p>
      </Card>
    );
  }
}

function Loading({ title }: { title: string }) {
  return (
    <Card title={title}>
      <div className="h-32 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800" />
    </Card>
  );
}

/** Label + figure, the shape every headline number on this page uses. */
function Figure({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">{label}</p>
      <p className="font-display mt-1 text-3xl text-zinc-900 tabular-nums dark:text-zinc-50">
        {value}
      </p>
      {hint ? (
        <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function Figures({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">{children}</div>
  );
}

async function money() {
  const settings = await getSettings();
  return (minor: number) =>
    formatMoney(minor, settings.currency, settings.locale);
}

async function SalesSection({ range }: { range: ReportRange }) {
  const [summary, trend, statuses, fmt] = await Promise.all([
    salesSummary(range),
    revenueTrend(range),
    ordersByStatus(range),
    money(),
  ]);

  return (
    <Card title="Sales">
      <Figures>
        <Figure label="Revenue" value={fmt(summary.netMinor)} />
        <Figure label="Orders" value={String(summary.orders)} />
        <Figure label="Average order" value={fmt(summary.averageOrderMinor)} />
        <Figure label="Items sold" value={String(summary.itemsSold)} />
      </Figures>

      <div className="mt-5">
        <h3 className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
          Revenue per {range.bucket}
        </h3>
        <TrendLine
          caption={`Revenue per ${range.bucket}`}
          points={trend.map((point) => ({
            bucket: point.bucket,
            value: point.revenueMinor,
            label: fmt(point.revenueMinor),
          }))}
        />
      </div>

      <div className="mt-5 grid gap-5 sm:grid-cols-2">
        <div>
          <h3 className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Orders by status
          </h3>
          <BarList
            items={statuses.map((row) => ({
              label: row.status.charAt(0) + row.status.slice(1).toLowerCase(),
              value: row.orders,
              display: String(row.orders),
              tone: row.status === "CANCELLED" ? "critical" : "series",
            }))}
          />
        </div>
        <div>
          <h3 className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            What made up the total
          </h3>
          <dl className="space-y-1.5 text-sm">
            <Row label="Items" value={fmt(summary.grossMinor)} />
            <Row label="Shipping" value={fmt(summary.shippingMinor)} />
            <Row label="Discounts" value={`-${fmt(summary.discountMinor)}`} />
            <Row label="Total" value={fmt(summary.netMinor)} strong />
          </dl>
        </div>
      </div>
    </Card>
  );
}

function Row({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div
      className={`flex justify-between gap-3 ${
        strong
          ? "border-t border-zinc-200 pt-1.5 font-medium text-zinc-900 dark:border-zinc-800 dark:text-zinc-100"
          : "text-zinc-600 dark:text-zinc-400"
      }`}
    >
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

async function CashSection({ range }: { range: ReportRange }) {
  const [cash, fmt] = await Promise.all([cashPosition(range), money()]);

  const settled = cash.deliveredOrders + cash.cancelledOrders;
  const successRate =
    settled === 0 ? null : Math.round((cash.deliveredOrders / settled) * 100);

  return (
    <Card title="Cash and delivery">
      <Figures>
        <Figure
          label="Collected"
          value={fmt(cash.collectedMinor)}
          hint="paid orders"
        />
        <Figure
          label="With couriers"
          value={fmt(cash.outstandingMinor)}
          hint={`${cash.openOrders} orders not yet paid`}
        />
        <Figure
          label="Delivered"
          value={successRate === null ? "--" : `${successRate}%`}
          hint={
            settled === 0
              ? "nothing settled yet"
              : `${cash.deliveredOrders} of ${settled} settled`
          }
        />
        <Figure
          label="Days to deliver"
          value={
            cash.avgDaysToDeliver === null
              ? "--"
              : cash.avgDaysToDeliver.toFixed(1)
          }
          hint="average, placed to delivered"
        />
      </Figures>

      <div className="mt-5">
        <h3 className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
          Where the money is
        </h3>
        <BarList
          items={[
            {
              label: "Collected",
              value: cash.collectedMinor,
              display: fmt(cash.collectedMinor),
              tone: "good",
            },
            {
              label: "Out with couriers",
              value: cash.outstandingMinor,
              display: fmt(cash.outstandingMinor),
              tone: "warning",
            },
            {
              label: "Cancelled",
              value: cash.lostMinor,
              display: fmt(cash.lostMinor),
              tone: "critical",
              note: `${cash.cancelledOrders} orders`,
            },
            {
              label: "Refunded",
              value: cash.refundedMinor,
              display: fmt(cash.refundedMinor),
              tone: "muted",
            },
          ]}
        />
      </div>
    </Card>
  );
}

async function ProductsSection({ range }: { range: ReportRange }) {
  const [products, categories, brands, fmt] = await Promise.all([
    topProducts(range),
    salesByCategory(range),
    salesByBrand(range),
    money(),
  ]);

  const costed = products.filter((row) => row.marginMinor !== null);
  const marginMinor = costed.reduce(
    (total, row) => total + (row.marginMinor ?? 0),
    0,
  );

  return (
    <Card title="Products">
      {products.length > 0 ? (
        <p className="mb-4 text-sm text-zinc-600 dark:text-zinc-400">
          {costed.length === products.length
            ? `Margin on these ${products.length}: ${fmt(marginMinor)}.`
            : costed.length === 0
              ? "No margin yet: none of these products has a cost recorded."
              : `Margin on the ${costed.length} with a cost recorded: ${fmt(marginMinor)}. The other ${products.length - costed.length} are left out rather than counted as free.`}
        </p>
      ) : null}

      <h3 className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
        Best sellers by revenue
      </h3>
      <BarList
        items={products.map((row) => ({
          label: row.name,
          value: row.revenueMinor,
          display: fmt(row.revenueMinor),
          note: `${row.units} sold${
            row.marginMinor === null
              ? " · no cost recorded"
              : ` · ${fmt(row.marginMinor)} margin`
          }`,
        }))}
      />

      <div className="mt-5 grid gap-5 sm:grid-cols-2">
        <div>
          <h3 className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            By category
          </h3>
          <BarList
            items={categories.map((row) => ({
              label: row.name,
              value: row.revenueMinor,
              display: fmt(row.revenueMinor),
            }))}
          />
        </div>
        <div>
          <h3 className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            By brand
          </h3>
          <BarList
            items={brands.map((row) => ({
              label: row.name,
              value: row.revenueMinor,
              display: fmt(row.revenueMinor),
            }))}
          />
        </div>
      </div>
    </Card>
  );
}

async function CustomersSection({ range }: { range: ReportRange }) {
  const [split, customers, cities, fmt] = await Promise.all([
    customerSplit(range),
    topCustomers(range),
    ordersByCity(range),
    money(),
  ]);

  const total = split.newCustomers + split.returningCustomers;

  return (
    <Card title="Customers">
      <Figures>
        <Figure
          label="New"
          value={String(split.newCustomers)}
          hint="first order from that address"
        />
        <Figure label="Returning" value={String(split.returningCustomers)} />
        <Figure
          label="Repeat rate"
          value={
            total === 0
              ? "--"
              : `${Math.round((split.returningCustomers / total) * 100)}%`
          }
          hint="of orders in this period"
        />
        <Figure label="Cities" value={String(cities.length)} />
      </Figures>

      <div className="mt-5 grid gap-5 sm:grid-cols-2">
        <div>
          <h3 className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Top customers
          </h3>
          <BarList
            items={customers.map((row) => ({
              label: row.name || row.email,
              value: row.spentMinor,
              display: fmt(row.spentMinor),
              note: `${row.orders} order${row.orders === 1 ? "" : "s"}`,
            }))}
          />
        </div>
        <div>
          <h3 className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            By city
          </h3>
          <BarList
            items={cities.map((row) => ({
              label: row.place,
              value: row.orders,
              display: String(row.orders),
              // Cancellations by city is the one that decides whether a place
              // is worth shipping to at all.
              note:
                row.cancelled > 0
                  ? `${row.cancelled} cancelled · ${fmt(row.revenueMinor)}`
                  : fmt(row.revenueMinor),
              tone: row.cancelled > row.orders / 2 ? "critical" : "series",
            }))}
          />
        </div>
      </div>
    </Card>
  );
}

async function StockSection({ range }: { range: ReportRange }) {
  const [stock, dead, fmt] = await Promise.all([
    stockSummary(),
    neverSold(range),
    money(),
  ]);

  return (
    <Card title="Stock">
      <Figures>
        <Figure
          label="Low stock"
          value={String(stock.lowStock)}
          hint="variants"
        />
        <Figure
          label="Sold out"
          value={String(stock.soldOut)}
          hint="variants"
        />
        <Figure
          label="Stock value"
          value={fmt(stock.retailValueMinor)}
          hint="at retail price"
        />
        <Figure
          label="At cost"
          value={fmt(stock.costValueMinor)}
          hint={
            stock.uncostedVariants > 0
              ? `${stock.uncostedVariants} variants have no cost`
              : "all variants costed"
          }
        />
      </Figures>

      <div className="mt-5">
        <h3 className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
          In stock, nothing sold in this period
        </h3>
        <BarList
          items={dead.map((row) => ({
            label: row.name,
            value: row.stock,
            display: `${row.stock} left`,
            note: row.sku,
            tone: "muted",
          }))}
        />
      </div>
    </Card>
  );
}
