import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { listMemberOrders, requireMember } from "@/lib/members";
import { getSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import { ClaimOrderForm } from "@/components/store/member-forms";
import {
  OrderBadges,
  OrderProgress,
  PrintedSummary,
  Sheet,
  Ticket,
} from "../../job-ticket";
import { link, skeleton, standaloneLink } from "../../styles";

export const metadata: Metadata = { title: "Orders" };

/**
 * Every order in the account, and a way to add one that is not.
 *
 * The list is job tickets rather than a table on purpose: the four things
 * somebody scans for -- which order, what state, where the parcel is, what it
 * cost -- do not line up into columns that read well on a phone, and this is
 * a page read on a phone.
 */
export default function MemberOrdersPage() {
  return (
    <div className="space-y-12">
      <Suspense fallback={<OrdersSkeleton />}>
        <OrderList />
      </Suspense>

      <Sheet className="space-y-5 p-5 sm:p-8">
        <div className="space-y-3">
          <h2 className="text-3xl">Add an older order</h2>
          <p className="max-w-prose text-sm text-ink-soft">
            Anything ordered before this account existed, or from another
            browser, can be added with its order number and the email or phone
            that is on it. That is the same proof the order lookup asks for.
          </p>
        </div>
        <ClaimOrderForm />
      </Sheet>
    </div>
  );
}

function OrdersSkeleton() {
  return (
    <div className="space-y-12">
      {[0, 1].map((key) => (
        <div key={key} className={`${skeleton} h-40`} />
      ))}
    </div>
  );
}

async function OrderList() {
  const member = await requireMember();
  const [orders, settings] = await Promise.all([
    listMemberOrders(member.id),
    getSettings(),
  ]);

  if (orders.length === 0) {
    return (
      <p className="border border-dashed border-border-subtle px-4 py-10 text-center text-ink-soft">
        No orders in this account yet.{" "}
        <Link href="/products" className={link}>
          Browse the shop
        </Link>
        , or add an older order below.
      </p>
    );
  }

  const { currency, locale } = settings;

  return (
    // The gap is wide enough for two tickets' crop marks to stand apart.
    <ul className="space-y-12">
      {orders.map((order) => (
        <li key={order.number}>
          <Ticket className="space-y-4 p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
              <div className="min-w-0 space-y-1">
                <h2 className="text-2xl">
                  <Link
                    href={`/account/orders/${order.number}`}
                    className={standaloneLink}
                  >
                    {order.number}
                  </Link>
                </h2>
                <p className="truncate text-ink">{order.summary}</p>
                <p className="text-sm text-ink-soft">
                  {order.placedAt.toLocaleDateString(locale, {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })}
                  , {order.itemCount} item{order.itemCount === 1 ? "" : "s"}
                </p>
              </div>

              <div className="flex flex-col gap-2 sm:items-end">
                <OrderProgress status={order.status} />
                <OrderBadges paymentStatus={order.paymentStatus} />
                <span className="font-semibold text-ink">
                  {formatMoney(order.totalMinor, currency, locale)}
                </span>
              </div>
            </div>

            {order.printed.length > 0 ? (
              <div className="border-t border-border-subtle pt-4">
                <PrintedSummary lines={order.printed} />
              </div>
            ) : null}

            {/* The tracking line, not the whole panel: a list of ten orders
                does not want ten bordered boxes in it. The order's own page has
                the full version. */}
            {order.hasTracking ? (
              <p className="border-t border-border-subtle pt-3 text-sm text-ink-soft">
                {[order.tracking.carrier, order.tracking.number]
                  .filter(Boolean)
                  .join(", ")}
                {order.tracking.url ? (
                  <>
                    {" "}
                    <a
                      href={order.tracking.url}
                      rel="nofollow noopener"
                      target="_blank"
                      className={standaloneLink}
                    >
                      Track this parcel
                    </a>
                  </>
                ) : null}
              </p>
            ) : null}
          </Ticket>
        </li>
      ))}
    </ul>
  );
}
