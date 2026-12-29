import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getMemberPayments, requireMember } from "@/lib/members";
import { getSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import { OrderBadges } from "../../job-ticket";
import { skeleton, standaloneLink } from "../../styles";
import { Figures } from "../figures";

export const metadata: Metadata = { title: "Payments" };

/**
 * Payments, in a shop that takes cash on delivery.
 *
 * There is no gateway, no stored card and no transaction ledger, so there is
 * nothing to show that is not already a fact about an order: what it came to,
 * whether the courier has collected it, and when. Inventing a "payment
 * method" row per order would be describing a system this shop does not have.
 *
 * Which is why the page leads with the two numbers that do mean something --
 * what is still to pay, and what has been paid -- and then lists the orders
 * behind them.
 */
export default function MemberPaymentsPage() {
  return (
    <Suspense fallback={<PaymentsSkeleton />}>
      <Payments />
    </Suspense>
  );
}

function PaymentsSkeleton() {
  return (
    <div className="space-y-8">
      <div className={`${skeleton} h-28`} />
      <div className={`${skeleton} h-64`} />
    </div>
  );
}

async function Payments() {
  const member = await requireMember();
  const [payments, settings] = await Promise.all([
    getMemberPayments(member.id),
    getSettings(),
  ]);

  const { currency, locale } = settings;
  const money = (minor: number) => formatMoney(minor, currency, locale);

  if (payments.orders.length === 0) {
    return (
      <p className="border border-dashed border-border-subtle px-4 py-10 text-center text-ink-soft">
        Nothing to pay and nothing paid. Orders appear here once you place
        them.
      </p>
    );
  }

  const shortDate = (value: Date) =>
    value.toLocaleDateString(locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });

  return (
    <div className="space-y-8">
      <Figures
        figures={[
          {
            label: "Still to pay",
            value: money(payments.dueMinor),
            note: settings.codNote,
          },
          {
            label: "Paid",
            value: money(payments.paidMinor),
            note: "Collected on delivery",
          },
          {
            label: "Refunded",
            value: money(payments.refundedMinor),
            note:
              payments.refundedMinor === 0
                ? "Nothing refunded"
                : "Returned to you",
          },
        ]}
      />

      {/* `.scroll-slim` rather than `.scroll-none`: this one really can be
          wider than a phone, so the bar is the thing that says to swipe. */}
      <div className="scroll-slim overflow-x-auto border border-border-subtle bg-surface">
        <table className="w-full min-w-xl text-sm">
          <thead className="border-b border-border-subtle text-left">
            <tr>
              <Th>Order</Th>
              <Th>Placed</Th>
              <Th>Method</Th>
              <Th>State</Th>
              <Th align="right">Amount</Th>
            </tr>
          </thead>
          <tbody>
            {payments.orders.map((order) => (
              <tr
                key={order.number}
                className="border-b border-border-subtle last:border-0"
              >
                <td className="px-4 py-1">
                  <Link
                    href={`/account/orders/${order.number}`}
                    className={standaloneLink}
                  >
                    {order.number}
                  </Link>
                </td>
                <td className="px-4 py-3 text-ink-soft">
                  {shortDate(order.placedAt)}
                </td>
                <td className="px-4 py-3 text-ink-soft">
                  {order.paymentMethod === "COD"
                    ? "Cash on delivery"
                    : order.paymentMethod}
                </td>
                <td className="px-4 py-3">
                  {/* A cancelled order is not a bill, whatever its payment
                      state says -- the figures above leave it out too. */}
                  <OrderBadges
                    paymentStatus={order.paymentStatus}
                    status={order.status === "CANCELLED" ? "CANCELLED" : undefined}
                  />
                  {order.paidAt ? (
                    <span className="mt-1 block text-ink-soft">
                      {shortDate(order.paidAt)}
                    </span>
                  ) : null}
                </td>
                <td className="px-4 py-3 text-right font-semibold text-ink">
                  {money(order.totalMinor)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-sm text-ink-soft">
        No card details are ever taken or stored. Every order is settled in
        cash with the courier.
      </p>
    </div>
  );
}

function Th({
  children,
  align = "left",
}: {
  children: React.ReactNode;
  align?: "left" | "right";
}) {
  return (
    <th
      scope="col"
      className={`px-4 py-3 text-sm font-normal text-ink-soft ${align === "right" ? "text-right" : ""}`}
    >
      {children}
    </th>
  );
}
