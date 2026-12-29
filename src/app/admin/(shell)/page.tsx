import Image from "next/image";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { connection } from "next/server";
import { isOwner, requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import { getCartStats } from "@/lib/carts-admin";
import { activityLink } from "@/lib/activity";
import { colorFromLabel } from "@/lib/mockups";
import { countOrdersByStatus } from "@/lib/orders-admin";
import { BarList, TrendLine } from "@/components/admin/charts";
import { MockupView } from "@/components/store/mockup-view";
import {
  percentChange,
  previousRange,
  resolveRange,
} from "@/lib/report-range";
import {
  cashPosition,
  customerSplit,
  ordersByCity,
  revenueTrend,
  salesSummary,
  topProducts,
} from "@/lib/reports";
import { StatusBadge } from "./orders/badges";
import { HousekeepingForm } from "./housekeeping-form";
import { sweepCartsAction } from "./actions";

type SearchParams = Promise<{ range?: string }>;

/** The part of the menu a block reads from; admin.css prints it in that ink. */
type Ink = "all" | "c" | "m" | "y" | "k";

/**
 * The dashboard, in the order of a working day.
 *
 * What can be done from here, then the orders the shop is holding and the
 * jobs to print next, then what else is waiting and what the shop holds, and
 * the sales last. Every figure is a link to the screen that can act on it: a
 * count that cannot be clicked is a dead end.
 *
 * Each block reads its own data behind its own <Suspense>, so the page shell
 * prerenders and a slow query holds up one block, not the screen.
 */
export default function AdminDashboardPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <div className="dash mx-auto flex max-w-7xl flex-col gap-10">
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          Dashboard
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          <Suspense fallback="What is waiting, what the shop holds and what has sold.">
            <Today />
          </Suspense>
        </p>
        <Suspense fallback={<Wait className="mt-6 h-36" />}>
          <Shortcuts />
        </Suspense>
      </header>

      <Suspense fallback={<Wait className="h-48" />}>
        <Pipeline />
      </Suspense>

      <Suspense fallback={<Wait className="h-72" />}>
        <Jobs />
      </Suspense>

      <Suspense fallback={<Wait className="h-24" />}>
        <Attention />
      </Suspense>

      <Suspense fallback={<Wait className="h-96" />}>
        <Sales searchParams={searchParams} />
      </Suspense>

      <Suspense fallback={<Wait className="h-56" />}>
        <Totals />
      </Suspense>

      <div className="dash-pair">
        <Suspense fallback={null}>
          <Changes />
        </Suspense>
        <Suspense fallback={null}>
          <Housekeeping />
        </Suspense>
      </div>
    </div>
  );
}

function Wait({ className }: { className: string }) {
  return (
    <div
      className={`animate-pulse border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900 ${className}`}
    />
  );
}

function Head({
  id,
  ink,
  title,
  children,
}: {
  id: string;
  ink: Ink;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="dash-h">
      <h2 id={id} data-ink={ink}>
        {title}
      </h2>
      {children}
    </div>
  );
}

/** The statuses an order passes through while it is still the shop's to move. */
const STAGES = [
  { status: "PENDING", label: "To confirm" },
  { status: "CONFIRMED", label: "To print and pack" },
  { status: "PACKED", label: "To ship" },
  { status: "SHIPPED", label: "With the courier" },
] as const;

/** Past this, an order the shop itself is holding is marked as waiting too long. */
const LATE_MS = 2 * 86_400_000;

/** "3 hours", "2 days": how long since, in the one unit worth saying. */
function ago(from: Date, now: number): string {
  const hours = Math.floor((now - from.getTime()) / 3_600_000);
  if (hours < 1) return "under an hour";
  if (hours < 48) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  return `${Math.floor(hours / 24)} days`;
}

const many = (count: number, one: string, other: string) =>
  count === 1 ? one : other;

/** The line under the title: the day, and the two totals nothing else adds up. */
async function Today() {
  await requireAdmin();
  await connection();

  const [settings, open, due] = await Promise.all([
    getSettings(),
    prisma.order.count({
      where: { status: { in: STAGES.map((stage) => stage.status) } },
    }),
    prisma.order.aggregate({
      where: { paymentStatus: "UNPAID", status: { not: "CANCELLED" } },
      _sum: { totalMinor: true },
    }),
  ]);

  const day = new Date().toLocaleDateString(settings.locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const money = formatMoney(
    due._sum.totalMinor ?? 0,
    settings.currency,
    settings.locale,
  );

  return `${day}. ${open} ${many(open, "order", "orders")} in progress, ${money} still to collect on delivery.`;
}

/**
 * Where the common jobs start. `owner` marks a screen a staff account is
 * turned away from, so it is not offered one; `plain` is a link the router
 * must leave alone, a file to download or a page for another tab.
 */
const SHORTCUTS: {
  href: string;
  label: string;
  hint: string;
  ink: Ink;
  owner?: true;
  plain?: "file" | "tab";
}[] = [
  {
    href: "/admin/products/new",
    label: "Add a product",
    hint: "A new item for the catalogue",
    ink: "m",
    owner: true,
  },
  {
    href: "/admin/import",
    label: "Import products",
    hint: "From a WooCommerce shop or file",
    ink: "m",
    owner: true,
  },
  {
    href: "/admin/orders/export",
    label: "Export orders",
    hint: "Every order as a CSV file",
    ink: "c",
    plain: "file",
  },
  {
    href: "/admin/customers",
    label: "Customers",
    hint: "Accounts and what they ordered",
    ink: "c",
  },
  {
    href: "/admin/pages",
    label: "Edit a page",
    hint: "About, FAQs, shipping, returns",
    ink: "y",
    owner: true,
  },
  {
    href: "/admin/appearance",
    label: "Change the look",
    hint: "Colours, corners and headings",
    ink: "y",
    owner: true,
  },
  {
    href: "/",
    label: "Open the shop",
    hint: "The storefront, in a new tab",
    ink: "y",
    plain: "tab",
  },
  {
    href: "/admin/settings",
    label: "Shop settings",
    hint: "Name, currency and contact details",
    ink: "k",
    owner: true,
  },
];

async function Shortcuts() {
  const owner = await isOwner();

  return (
    <nav aria-label="Shortcuts" className="dash-go">
      {SHORTCUTS.filter((item) => owner || !item.owner).map((item) => {
        const text = (
          <>
            <b>{item.label}</b>
            <small>{item.hint}</small>
          </>
        );
        return item.plain ? (
          <a
            key={item.href}
            href={item.href}
            data-ink={item.ink}
            {...(item.plain === "tab"
              ? { target: "_blank", rel: "noopener" }
              : { download: true })}
          >
            {text}
          </a>
        ) : (
          <Link key={item.href} href={item.href} data-ink={item.ink}>
            {text}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * The orders the shop has not finished with, stage by stage.
 *
 * An ordered list because it is one: an order moves left to right and never
 * back. The fifth step is not a status. Payment is cash on delivery, so a
 * delivered order is only finished once somebody records the cash, and until
 * then it is the easiest thing in the shop to forget.
 */
async function Pipeline() {
  await requireAdmin();
  await connection();

  const [settings, grouped, cash] = await Promise.all([
    getSettings(),
    prisma.order.groupBy({
      by: ["status"],
      where: { status: { in: STAGES.map((stage) => stage.status) } },
      _count: { _all: true },
      _sum: { totalMinor: true },
      _min: { placedAt: true },
    }),
    prisma.order.aggregate({
      where: { status: "DELIVERED", paymentStatus: "UNPAID" },
      _count: { _all: true },
      _sum: { totalMinor: true },
      _min: { deliveredAt: true },
    }),
  ]);

  const now = new Date().getTime();
  const steps = [
    ...STAGES.map((stage) => {
      const row = grouped.find((entry) => entry.status === stage.status);
      return {
        label: stage.label,
        href: `/admin/orders?status=${stage.status}`,
        ink: "c" as Ink,
        count: row?._count._all ?? 0,
        minor: row?._sum.totalMinor ?? 0,
        since: row?._min.placedAt ?? null,
        // A parcel is the courier's to be slow with; the rest are the shop's.
        ours: stage.status !== "SHIPPED",
      };
    }),
    {
      label: "Cash to record",
      href: "/admin/orders?status=DELIVERED&payment=UNPAID",
      ink: "y" as Ink,
      count: cash._count._all,
      minor: cash._sum.totalMinor ?? 0,
      since: cash._min.deliveredAt,
      ours: true,
    },
  ];

  return (
    <section aria-labelledby="dash-orders">
      <Head id="dash-orders" ink="c" title="Orders in progress">
        <Link href="/admin/orders" className="dash-more">
          All orders
        </Link>
      </Head>

      <ol className="dash-line">
        {steps.map((step) => (
          <li key={step.label}>
            <Link
              href={step.href}
              className="dash-step"
              data-ink={step.ink}
              data-empty={step.count === 0 || undefined}
            >
              <span>{step.label}</span>
              <b className="font-display">{step.count}</b>
              <span className="dash-step-sum">
                {step.count === 0
                  ? "Nothing waiting"
                  : formatMoney(
                      step.minor,
                      settings.currency,
                      settings.locale,
                    )}
              </span>
              {step.since ? (
                <small
                  data-late={
                    (step.ours && now - step.since.getTime() > LATE_MS) ||
                    undefined
                  }
                >
                  {`longest wait ${ago(step.since, now)}`}
                </small>
              ) : null}
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * The six orders that have waited longest, as the jobs they are: the product
 * with the customer's artwork on it, the way the print room will see it.
 *
 * Shipped orders are left out. Nothing more happens to those in the shop.
 */
async function Jobs() {
  await requireAdmin();
  await connection();

  const [settings, orders] = await Promise.all([
    getSettings(),
    prisma.order.findMany({
      where: { status: { in: ["PENDING", "CONFIRMED", "PACKED"] } },
      orderBy: { placedAt: "asc" },
      take: 6,
      select: {
        number: true,
        customerName: true,
        city: true,
        status: true,
        totalMinor: true,
        placedAt: true,
        items: {
          select: {
            productName: true,
            variantLabel: true,
            qty: true,
            mockup: true,
            imagePath: true,
            prints: {
              orderBy: { position: "asc" },
              select: {
                side: true,
                previewPath: true,
                x: true,
                y: true,
                w: true,
                h: true,
              },
            },
          },
        },
      },
    }),
  ]);

  const now = new Date().getTime();

  return (
    <section aria-labelledby="dash-next">
      <Head id="dash-next" ink="c" title="Next orders">
        <span className="dash-note">Longest wait first</span>
      </Head>

      {orders.length === 0 ? (
        <p className="dash-none">
          No orders are waiting. New ones show here with their artwork.
        </p>
      ) : (
        <ul className="dash-jobs">
          {orders.map((order) => {
            const [first, ...rest] = order.items;
            const detail = [
              first && first.variantLabel !== "Default"
                ? first.variantLabel
                : null,
              rest.length > 0
                ? `and ${rest.length} more ${many(rest.length, "line", "lines")}`
                : null,
            ]
              .filter(Boolean)
              .join(", ");

            return (
              <li key={order.number}>
                <Link
                  href={`/admin/orders/${order.number}`}
                  className="dash-job"
                >
                  <span className="dash-job-art">
                    {first?.mockup ? (
                      <MockupView
                        mockup={first.mockup}
                        // The side that carries a print, or there is nothing to see.
                        side={first.prints[0]?.side}
                        color={colorFromLabel(first.variantLabel)}
                        prints={first.prints.map((print) => ({
                          side: print.side,
                          src: print.previewPath,
                          x: print.x,
                          y: print.y,
                          w: print.w,
                          h: print.h,
                        }))}
                        className="size-full"
                      />
                    ) : first?.imagePath ? (
                      <Image
                        src={first.imagePath}
                        alt=""
                        width={240}
                        height={240}
                        className="size-full object-cover"
                      />
                    ) : null}
                    <span
                      className="dash-job-age"
                      data-late={
                        now - order.placedAt.getTime() > LATE_MS || undefined
                      }
                    >
                      {`waiting ${ago(order.placedAt, now)}`}
                    </span>
                  </span>

                  <span className="dash-job-body">
                    <span className="dash-job-no font-display">
                      {order.number}
                    </span>
                    {first ? (
                      <span className="dash-job-what">{`${first.qty} × ${first.productName}`}</span>
                    ) : null}
                    {detail ? <span>{detail}</span> : null}
                    <span>{`${order.customerName}, ${order.city}`}</span>
                    <span className="dash-job-foot">
                      <StatusBadge status={order.status} />
                      <b>
                        {formatMoney(
                          order.totalMinor,
                          settings.currency,
                          settings.locale,
                        )}
                      </b>
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * What else is waiting, outside the order queue.
 *
 * Only ever the things that are wrong: a row appears when its count is above
 * zero and goes when somebody deals with it.
 */
async function Attention() {
  await requireAdmin();

  const [settings, quotesWaiting, reviewsWaiting, untracked, drafts, hidden] =
    await Promise.all([
      getSettings(),
      prisma.quoteRequest.count({ where: { answeredAt: null } }),
      prisma.review.count({ where: { isApproved: false } }),
      prisma.order.count({
        where: { status: "SHIPPED", trackingNumber: null },
      }),
      prisma.product.count({ where: { status: "DRAFT" } }),
      prisma.page.count({ where: { isPublished: false } }),
    ]);

  const contact =
    settings.whatsappNumber || settings.phone || settings.supportEmail;

  const todo: { ink: Ink; count?: number; text: string; href: string }[] = [];
  // First, because somebody is waiting by the phone for it.
  if (quotesWaiting > 0)
    todo.push({
      ink: "c",
      count: quotesWaiting,
      text: many(
        quotesWaiting,
        "quote request is waiting for an answer",
        "quote requests are waiting for an answer",
      ),
      href: "/admin/quotes",
    });
  if (reviewsWaiting > 0)
    todo.push({
      ink: "c",
      count: reviewsWaiting,
      text: many(
        reviewsWaiting,
        "review is waiting for approval",
        "reviews are waiting for approval",
      ),
      href: "/admin/reviews",
    });
  if (untracked > 0)
    todo.push({
      ink: "c",
      count: untracked,
      text: many(
        untracked,
        "shipped order has no tracking number",
        "shipped orders have no tracking number",
      ),
      href: "/admin/orders?status=SHIPPED",
    });
  if (drafts > 0)
    todo.push({
      ink: "m",
      count: drafts,
      text: many(
        drafts,
        "product is still a draft",
        "products are still drafts",
      ),
      href: "/admin/products?status=DRAFT",
    });
  if (hidden > 0)
    todo.push({
      ink: "y",
      count: hidden,
      text: many(hidden, "page is not published", "pages are not published"),
      href: "/admin/pages",
    });
  if (!contact)
    todo.push({
      ink: "k",
      text: "The shop shows no phone, WhatsApp or email address",
      href: "/admin/settings",
    });

  return (
    <section aria-labelledby="dash-todo">
      <Head id="dash-todo" ink="all" title="Needs attention" />
      {todo.length === 0 ? (
        <p className="dash-none">Nothing else needs you right now.</p>
      ) : (
        <ul className="dash-todo">
          {todo.map((item) => (
            <li key={item.text}>
              <Link href={item.href} data-ink={item.ink}>
                <span>
                  {item.count === undefined ? null : <b>{item.count} </b>}
                  {item.text}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * What the shop holds, all time.
 *
 * Always all eight figures, zero or not: a figure that comes and goes cannot
 * be found. The two stock figures link to the product filters that count the
 * same way, which the admin harness checks.
 */
async function Totals() {
  await requireAdmin();

  const [
    settings,
    orders,
    products,
    lowStock,
    soldOut,
    paid,
    customers,
    reviews,
    pages,
    pagesLive,
  ] = await Promise.all([
    getSettings(),
    countOrdersByStatus(),
    prisma.product.groupBy({ by: ["status"], _count: { _all: true } }),
    // Both stock figures ignore made-to-order products: they have no stock to
    // be low on, and counting them as sold out would be a standing false alarm.
    prisma.productVariant.count({
      where: {
        isActive: true,
        product: { trackInventory: true },
        stock: { gt: 0, lte: prisma.productVariant.fields.lowStockAt },
      },
    }),
    prisma.productVariant.count({
      where: { isActive: true, stock: 0, product: { trackInventory: true } },
    }),
    prisma.order.aggregate({
      where: { paymentStatus: "PAID" },
      _sum: { totalMinor: true },
    }),
    prisma.customer.count(),
    prisma.review.aggregate({
      where: { isApproved: true },
      _count: { _all: true },
      _avg: { rating: true },
    }),
    prisma.page.count(),
    prisma.page.count({ where: { isPublished: true } }),
  ]);

  const published =
    products.find((row) => row.status === "PUBLISHED")?._count._all ?? 0;
  const allProducts = products.reduce((sum, row) => sum + row._count._all, 0);
  const hidden = pages - pagesLive;

  // Row by row: the orders in cyan, then the catalogue and the shop window.
  const totals: {
    ink: Ink;
    label: string;
    value: string;
    hint: string;
    href: string;
  }[] = [
    {
      ink: "c",
      label: "Orders",
      value: String(orders.all),
      hint: `${orders.DELIVERED} delivered, ${orders.CANCELLED} cancelled`,
      href: "/admin/orders",
    },
    {
      ink: "c",
      label: "Collected",
      value: formatMoney(
        paid._sum.totalMinor ?? 0,
        settings.currency,
        settings.locale,
      ),
      hint: "from paid orders, all time",
      href: "/admin/orders?payment=PAID",
    },
    {
      ink: "c",
      label: "Customers",
      value: String(customers),
      hint: "with an account",
      href: "/admin/customers",
    },
    {
      ink: "c",
      label: "Reviews",
      value: String(reviews._count._all),
      hint:
        reviews._avg.rating === null
          ? "none published yet"
          : `average ${reviews._avg.rating.toFixed(1)} out of 5`,
      href: "/admin/reviews",
    },
    {
      ink: "m",
      label: "Products",
      value: String(published),
      hint: `published, of ${allProducts} in the catalogue`,
      href: "/admin/products",
    },
    {
      ink: "m",
      label: "Low stock",
      value: String(lowStock),
      hint: "variants at or below their threshold",
      href: "/admin/products?stock=low",
    },
    {
      ink: "m",
      label: "Sold out",
      value: String(soldOut),
      hint: "active variants at zero",
      href: "/admin/products?stock=out",
    },
    {
      ink: "y",
      label: "Pages",
      value: String(pagesLive),
      hint: hidden > 0 ? `published, ${hidden} not` : "all of them published",
      href: "/admin/pages",
    },
  ];

  return (
    <section aria-labelledby="dash-totals">
      <Head id="dash-totals" ink="all" title="The shop in numbers" />
      <div className="dash-grid">
        {totals.map((tile) => (
          <Link key={tile.label} href={tile.href} data-ink={tile.ink}>
            <span>{tile.label}</span>
            <b className="font-display">{tile.value}</b>
            <small>{tile.hint}</small>
          </Link>
        ))}
      </div>
    </section>
  );
}

/** The spans the sales block can be read over. Reports has the rest. */
const SPANS = [
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
  { value: "12m", label: "12 months" },
] as const;

/**
 * Sales over a chosen span, each headline figure against the span before it.
 *
 * Four spans and no date fields: this is the glance, and /admin/reports is
 * where the questions get asked properly. The choice is a query string, so it
 * needs no JavaScript and a view can be bookmarked.
 */
async function Sales({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();
  await connection();

  const { range: asked } = await searchParams;
  const span = SPANS.find((entry) => entry.value === asked) ?? SPANS[1];
  const range = resolveRange({ range: span.value }, new Date());
  const before = previousRange(range);

  const head = (
    <Head id="sales" ink="all" title="Sales">
      <nav aria-label="Period" className="dash-range">
        {SPANS.map((entry) => (
          <Link
            key={entry.value}
            href={`/admin?range=${entry.value}#sales`}
            aria-current={entry.value === span.value ? "true" : undefined}
          >
            {entry.label}
          </Link>
        ))}
      </nav>
      <Link href={`/admin/reports?range=${span.value}`} className="dash-more">
        All reports
      </Link>
    </Head>
  );

  // A glance is not worth taking the dashboard down for. There is no error
  // boundary in the admin, so an uncaught throw here would blank the whole
  // page; /admin/reports runs the same queries and names what failed.
  const data = await Promise.all([
    getSettings(),
    salesSummary(range),
    before ? salesSummary(before) : null,
    revenueTrend(range),
    cashPosition(range),
    topProducts(range, 5),
    ordersByCity(range, 5),
    customerSplit(range),
  ]).catch(() => null);

  if (!data) {
    return (
      <section aria-labelledby="sales">
        {head}
        <p className="dash-none">
          The sales figures could not be read. The reports screen says what
          failed.
        </p>
      </section>
    );
  }

  const [settings, now, was, trend, cash, products, cities, split] = data;
  const fmt = (minor: number) =>
    formatMoney(minor, settings.currency, settings.locale);

  const against = (current: number, earlier: number | undefined) => {
    const change =
      earlier === undefined ? null : percentChange(current, earlier);
    if (change === null) return { text: "nothing before to compare with" };
    if (change === 0) return { text: `level with the ${span.label} before` };
    return {
      dir: change > 0 ? "up" : "down",
      text: `${change > 0 ? "up" : "down"} ${Math.abs(change)}% on the ${span.label} before`,
    };
  };

  const figures = [
    {
      label: "Sales",
      value: fmt(now.netMinor),
      change: against(now.netMinor, was?.netMinor),
    },
    {
      label: "Orders",
      value: String(now.orders),
      change: against(now.orders, was?.orders),
    },
    {
      label: "Units",
      value: String(now.itemsSold),
      change: against(now.itemsSold, was?.itemsSold),
    },
    {
      label: "Average order",
      value: fmt(now.averageOrderMinor),
      change: against(now.averageOrderMinor, was?.averageOrderMinor),
    },
  ];

  return (
    <section aria-labelledby="sales" className="flex flex-col gap-4">
      {head}

      <dl className="dash-grid -mt-4">
        {figures.map((figure) => (
          <div key={figure.label}>
            <dt>{figure.label}</dt>
            <dd>
              <b className="font-display">{figure.value}</b>
              <small data-dir={figure.change.dir}>{figure.change.text}</small>
            </dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title={`Sales per ${range.bucket}`} className="lg:col-span-2">
          <TrendLine
            caption={`Sales per ${range.bucket}, last ${span.label}`}
            points={trend.map((point) => ({
              bucket: point.bucket,
              value: point.revenueMinor,
              label: fmt(point.revenueMinor),
            }))}
          />
        </Panel>

        <Panel title="Cash">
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
                note: `${cash.openOrders} ${many(cash.openOrders, "order", "orders")}`,
              },
              {
                label: "Cancelled",
                value: cash.lostMinor,
                display: fmt(cash.lostMinor),
                tone: "critical",
                note: `${cash.cancelledOrders} ${many(cash.cancelledOrders, "order", "orders")}`,
              },
            ]}
          />
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Best sellers">
          <BarList
            items={products.map((row) => ({
              label: row.name,
              value: row.revenueMinor,
              display: fmt(row.revenueMinor),
              note: `${row.units} ${many(row.units, "unit", "units")}`,
            }))}
          />
        </Panel>

        <Panel title="Where orders go">
          <BarList
            items={cities.map((row) => ({
              label: row.place,
              value: row.orders,
              display: String(row.orders),
              note:
                row.cancelled > 0 ? `${row.cancelled} cancelled` : undefined,
            }))}
          />
        </Panel>

        <Panel title="Customers">
          <BarList
            items={[
              {
                label: "Ordering for the first time",
                value: split.newCustomers,
                display: String(split.newCustomers),
              },
              {
                label: "Back again",
                value: split.returningCustomers,
                display: String(split.returningCustomers),
                tone: "good",
              },
            ]}
          />
        </Panel>
      </div>
    </section>
  );
}

function Panel({
  title,
  className = "",
  children,
}: {
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`dash-panel ${className}`}>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

/**
 * The last few entries of the activity log.
 *
 * Owners only, as the log itself is: who changed what is not a staff
 * account's to read, here or there.
 */
async function Changes() {
  await requireAdmin();
  if (!(await isOwner())) return null;

  const [settings, rows] = await Promise.all([
    getSettings(),
    prisma.activityLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 6,
      select: {
        id: true,
        actorName: true,
        entity: true,
        entityId: true,
        message: true,
        createdAt: true,
      },
    }),
  ]);

  if (rows.length === 0) return null;

  return (
    <section aria-labelledby="dash-log">
      <Head id="dash-log" ink="k" title="Latest changes">
        <Link href="/admin/activity" className="dash-more">
          All activity
        </Link>
      </Head>

      <ul className="dash-panel dash-log">
        {rows.map((row) => {
          const href = activityLink(row.entity, row.entityId);
          return (
            <li key={row.id}>
              <time dateTime={row.createdAt.toISOString()}>
                {row.createdAt.toLocaleString(settings.locale, {
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </time>
              <p>
                <b>{row.actorName}</b> {row.message}
                {href ? (
                  <>
                    {" "}
                    <Link href={href} className="dash-more">
                      Open
                    </Link>
                  </>
                ) : null}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * How long a guest cart has to be quiet before this screen offers to clear it.
 *
 * Thirty days is a default in a field, not a rule: the form lets an owner pick
 * another number, and nothing else in the app reads this.
 */
const SWEEP_DAYS = 30;

/**
 * Guest carts accumulate because there are no accounts: every crawler and
 * every abandoned browse leaves a row that nothing ever deletes. The counts
 * are information any admin may see; clearing is an owner's call, because
 * deleted rows do not come back.
 */
async function Housekeeping() {
  await requireAdmin();

  const [stats, owner] = await Promise.all([
    getCartStats(SWEEP_DAYS),
    isOwner(),
  ]);

  // An empty cart table needs no housekeeping.
  if (stats.total === 0) return null;

  return (
    <section aria-labelledby="dash-carts">
      <Head id="dash-carts" ink="k" title="Housekeeping" />

      <div className="dash-panel">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {`Anyone who adds something gets a cart, signed in or not, and nothing removes them. ` +
            `${stats.total} cart${stats.total === 1 ? "" : "s"}, ${stats.empty} of them empty. ` +
            `${stats.staleEmpty} empty cart${stats.staleEmpty === 1 ? " has" : "s have"} been quiet for ${SWEEP_DAYS} days or more, ` +
            `or ${stats.stale} counting baskets somebody left full.`}
        </p>

        <div className="mt-4 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          {owner ? (
            <HousekeepingForm
              action={sweepCartsAction}
              defaultDays={SWEEP_DAYS}
            />
          ) : (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Clearing carts is limited to owner accounts.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
