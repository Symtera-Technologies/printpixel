import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { getMemberOrder, requireMember } from "@/lib/members";
import { getSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import { colorFromLabel } from "@/lib/mockups";
import { MockupView } from "@/components/store/mockup-view";
import {
  OrderSteps,
  TrackingPanel,
  totalLabel,
} from "@/components/store/order-progress";
import { OrderBadges, PrintedSides, Sheet, Ticket } from "../../../job-ticket";
import { skeleton, standaloneLink } from "../../../styles";

type Props = PageProps<"/account/orders/[number]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { number } = await params;
  return {
    title: `Order ${number}`,
    robots: { index: false, follow: false },
  };
}

/**
 * One order, in full.
 *
 * getMemberOrder() scopes by customerId in the WHERE clause, so an order
 * belonging to somebody else is indistinguishable from one that does not
 * exist -- both are null, and both render the panel below. That is what stops
 * this page being used to find out which order numbers are real.
 */
export default function MemberOrderPage({ params }: Props) {
  return (
    <Suspense fallback={<OrderSkeleton />}>
      <OrderBody params={params} />
    </Suspense>
  );
}

function OrderSkeleton() {
  return (
    <div className="space-y-10">
      <div className={`${skeleton} h-40`} />
      <div className={`${skeleton} h-72`} />
    </div>
  );
}

async function OrderBody({ params }: { params: Props["params"] }) {
  const member = await requireMember();
  const { number } = await params;

  const [order, settings] = await Promise.all([
    getMemberOrder(member.id, number),
    getSettings(),
  ]);

  if (!order) {
    return (
      <div className="max-w-xl space-y-5">
        <h2 className="text-3xl">We cannot show that order here</h2>
        <p className="text-ink-soft">
          It is not in this account. If you placed it before signing up, add it
          with its order number and the email or phone it was placed with.
        </p>
        <Link href="/account/orders" className="btn btn--ghost btn--sm">
          Back to your orders
        </Link>
      </div>
    );
  }

  const { currency, locale } = settings;
  const money = (minor: number) => formatMoney(minor, currency, locale);

  const date = (value: Date) =>
    value.toLocaleDateString(locale, {
      day: "numeric",
      month: "long",
      year: "numeric",
    });

  return (
    <div className="space-y-10">
      <Link href="/account/orders" className={standaloneLink}>
        Back to your orders
      </Link>

      <Ticket className="space-y-6 p-5 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
          <div className="space-y-2">
            <h2 className="text-3xl sm:text-4xl">
              {order.number}
            </h2>
            <p className="text-sm text-ink-soft">
              Placed {date(order.placedAt)}
            </p>
          </div>
          <OrderBadges
            status={order.status}
            paymentStatus={order.paymentStatus}
          />
        </div>

        <OrderSteps status={order.status} />
      </Ticket>

      <div className="grid items-start gap-8 lg:grid-cols-[1fr_20rem]">
        <Sheet className="p-5 sm:p-8">
          <h2 className="text-3xl">What you ordered</h2>

          <ul className="mt-2 divide-y divide-border-subtle">
            {order.items.map((item) => {
              // A printed line is shown by its mockups, which say more than
              // the catalogue photo: this is the job, not the blank.
              const printed = item.prints.length > 0;

              return (
                <li key={item.id} className="space-y-5 py-5">
                  <div className="flex gap-4">
                    {printed ? null : (
                      <span className="relative size-16 shrink-0 overflow-hidden bg-surface-raised">
                        {item.imagePath ? (
                          <Image
                            src={item.imagePath}
                            alt=""
                            fill
                            sizes="64px"
                            className="object-cover"
                          />
                        ) : item.mockup ? (
                          // No photo, but the product has a drawing.
                          <MockupView
                            mockup={item.mockup}
                            color={colorFromLabel(item.variantLabel)}
                            className="size-full"
                          />
                        ) : null}
                      </span>
                    )}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="font-semibold text-ink">
                        {item.productName}
                      </p>
                      {item.variantLabel && item.variantLabel !== "Default" ? (
                        <p className="text-sm text-ink-soft">
                          {item.variantLabel}
                        </p>
                      ) : null}
                      <p className="text-sm text-ink-soft">
                        SKU {item.sku}, {money(item.unitPriceMinor)} ×{" "}
                        {item.qty}
                      </p>
                    </div>
                    <span className="shrink-0 font-semibold text-ink">
                      {money(item.lineTotalMinor)}
                    </span>
                  </div>

                  {printed ? <PrintedSides line={item} /> : null}

                  {item.notes ? (
                    <div className="space-y-1 text-sm">
                      <p className="font-semibold text-ink">
                        Your note to the print room
                      </p>
                      {/* Customer-entered text, rendered as text and never as HTML. */}
                      <p className="max-w-prose whitespace-pre-line text-ink-soft">
                        {item.notes}
                      </p>
                    </div>
                  ) : null}

                  {item.productSlug ? (
                    <Link
                      href={`/products/${item.productSlug}`}
                      className="btn btn--ghost btn--sm"
                    >
                      Order again
                      <span className="sr-only">: {item.productName}</span>
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>

          <dl className="space-y-2 border-t border-border-subtle pt-5 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-ink-soft">Subtotal</dt>
              <dd className="text-ink">{money(order.subtotalMinor)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-ink-soft">Shipping</dt>
              <dd className="text-ink">
                {order.shippingMinor === 0
                  ? "Free"
                  : money(order.shippingMinor)}
              </dd>
            </div>
            {order.discountMinor > 0 ? (
              <div className="flex justify-between gap-4">
                <dt className="text-ink-soft">Discount</dt>
                <dd className="text-ink">-{money(order.discountMinor)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-4 border-t border-border-subtle pt-3 text-lg font-semibold text-ink">
              <dt>{totalLabel(order.paymentStatus)}</dt>
              <dd>{money(order.totalMinor)}</dd>
            </div>
          </dl>
        </Sheet>

        <aside className="space-y-5">
          <TrackingPanel tracking={order.tracking} />

          {/* A list of terms rather than headings: these are labels on three
              facts, and a heading here would be set in the display face. */}
          <Sheet className="p-5 text-sm sm:p-6">
            <dl className="space-y-6 text-ink-soft [&_dd]:mt-1 [&_dt]:font-semibold [&_dt]:text-ink">
              <div>
                <dt>Delivering to</dt>
                <dd className="text-ink">{order.customerName}</dd>
                {order.address.map((line) => (
                  <dd key={line}>{line}</dd>
                ))}
                <dd>{order.phone}</dd>
              </div>

              <div>
                <dt>Payment</dt>
                <dd>
                  {order.paymentMethod === "COD"
                    ? "Cash on delivery"
                    : order.paymentMethod}
                </dd>
                <dd>
                  {order.paymentStatus === "PAID" && order.paidAt
                    ? `Paid ${date(order.paidAt)}`
                    : order.paymentStatus === "REFUNDED"
                      ? "Refunded"
                      : `${money(order.totalMinor)} to pay on delivery`}
                </dd>
              </div>

              {order.notes ? (
                <div>
                  <dt>Your notes</dt>
                  {/* Customer-entered text, rendered as text and never as HTML. */}
                  <dd className="whitespace-pre-line">{order.notes}</dd>
                </div>
              ) : null}
            </dl>
          </Sheet>
        </aside>
      </div>

      {/*
       * Built from the order's own timestamps, not from its event log: the
       * log is written for the shop and carries staff names and internal
       * notes. See timelineOf() in lib/members.ts.
       */}
      <section className="space-y-4">
        <h2 className="text-2xl">What has happened</h2>
        <ol className="space-y-2 text-sm">
          {order.timeline.map((step) => (
            <li key={step.label} className="flex flex-wrap gap-x-3 gap-y-0.5">
              <span className="w-36 shrink-0 text-ink-soft">
                {date(step.at)}
              </span>
              <span className="text-ink">{step.label}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
