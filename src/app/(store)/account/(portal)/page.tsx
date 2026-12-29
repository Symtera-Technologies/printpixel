import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getMemberPayments, requireMember } from "@/lib/members";
import { getSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import { OrderSteps, TrackingPanel } from "@/components/store/order-progress";
import { OrderBadges, PrintedSummary, Ticket } from "../job-ticket";
import { link, skeleton, standaloneLink } from "../styles";
import { Figures } from "./figures";

export const metadata: Metadata = { title: "Overview" };

type Props = PageProps<"/account">;

/**
 * The overview: the one order somebody is actually wondering about, and the
 * two numbers that matter in a cash-on-delivery shop -- what is still to pay,
 * and what has been.
 *
 * Everything reads the session, so it all sits inside <Suspense>. Reading it
 * at the top level would cost the segment its static shell; the long version
 * is in lib/auth.ts.
 */
export default function MemberOverviewPage({ searchParams }: Props) {
  return (
    <div className="space-y-8">
      <Suspense fallback={null}>
        <AttachedNotice searchParams={searchParams} />
      </Suspense>

      <Suspense fallback={<OverviewSkeleton />}>
        <Overview />
      </Suspense>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-10">
      <div className={`${skeleton} h-28`} />
      <div className={`${skeleton} h-64`} />
    </div>
  );
}

/**
 * "Two orders from this browser are now in your account."
 *
 * Signing in quietly attaches the orders this browser holds receipts for,
 * which is a good thing to do and a bad thing to do silently -- orders
 * appearing unannounced reads as the shop knowing more than it was told. The
 * count arrives as a query parameter from the action; see portal() there.
 */
async function AttachedNotice({
  searchParams,
}: {
  searchParams: Props["searchParams"];
}) {
  const raw = (await searchParams)["attached"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  const attached = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(attached) || attached < 1) return null;

  return (
    <p
      role="status"
      className="ui-msg ui-msg--ok px-4 py-3 text-sm"
    >
      {attached === 1
        ? "One order placed in this browser has been added to your account."
        : `${attached} orders placed in this browser have been added to your account.`}
    </p>
  );
}

async function Overview() {
  const member = await requireMember();
  const [payments, settings] = await Promise.all([
    getMemberPayments(member.id),
    getSettings(),
  ]);

  const { currency, locale } = settings;
  const money = (minor: number) => formatMoney(minor, currency, locale);
  const orders = payments.orders;

  // The order worth showing is the newest one still in motion; failing that,
  // simply the newest. Somebody signing in has usually come to check on a
  // parcel, not to admire their history.
  const open =
    orders.find(
      (order) => order.status !== "DELIVERED" && order.status !== "CANCELLED",
    ) ?? orders[0];

  const delivered = orders.filter((order) => order.status === "DELIVERED").length;

  if (!open) {
    return (
      <div className="max-w-xl space-y-6">
        <h2 className="text-3xl">Nothing here yet</h2>
        <p className="text-ink-soft">
          Orders you place while signed in will appear here, with where they
          have got to and what is left to pay.
        </p>
        <div className="pb-2.5">
          <Link href="/products" className="btn">
            Browse the shop
          </Link>
        </div>
        <p className="text-sm text-ink-soft">
          Ordered before you had an account?{" "}
          <Link href="/account/orders" className={link}>
            Add an older order
          </Link>
          .
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      <Figures
        figures={[
          {
            label: "Orders",
            value: String(orders.length),
            note: `${delivered} delivered`,
          },
          {
            label: "Still to pay",
            value: money(payments.dueMinor),
            note: "Cash, on delivery",
          },
          {
            label: "Paid so far",
            value: money(payments.paidMinor),
            note:
              payments.refundedMinor > 0
                ? `${money(payments.refundedMinor)} refunded`
                : "Across every order",
          },
        ]}
      />

      <Ticket className="space-y-6 p-5 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
          <div className="space-y-2">
            <h2 className="text-3xl">
              {open.status === "DELIVERED" || open.status === "CANCELLED"
                ? "Your last order"
                : "Your order in progress"}
            </h2>
            <p className="text-sm text-ink-soft">
              {open.summary}, placed{" "}
              {open.placedAt.toLocaleDateString(locale, {
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
            </p>
          </div>
          <OrderBadges status={open.status} paymentStatus={open.paymentStatus} />
        </div>

        <OrderSteps status={open.status} />

        <PrintedSummary lines={open.printed} />

        <TrackingPanel tracking={open.tracking} />

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-3">
          <Link
            href={`/account/orders/${open.number}`}
            className={standaloneLink}
          >
            Order {open.number}
          </Link>
          <span className="font-semibold text-ink">
            {money(open.totalMinor)}
          </span>
        </div>
      </Ticket>

      <p>
        <Link href="/account/orders" className={standaloneLink}>
          {orders.length === 1
            ? "Your orders"
            : `All ${orders.length} orders`}
        </Link>
      </p>
    </div>
  );
}
