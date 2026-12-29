import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getOrderReceipt, type OrderReceipt } from "@/lib/orders";
import { colorFromLabel } from "@/lib/mockups";
import { getSettings, type StoreSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import { OrderLookupForm } from "@/components/store/order-lookup-form";
import {
  OrderSteps,
  StatusMark,
  TrackingPanel,
  paymentTone,
  statusLabel,
  statusTone,
  totalLabel,
} from "@/components/store/order-progress";
import { JobProofs, JobSpec, linkClass, skeletonClass } from "../../cart/job";

type Props = PageProps<"/order/[number]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { number } = await params;
  return {
    title: `Order ${number}`,
    // A receipt carries a name, an address and a phone number. It must never
    // be indexed, and it must not be followed either.
    robots: { index: false, follow: false },
  };
}

/**
 * The order receipt.
 *
 * Access comes from the signed cookie written when the order was placed, not
 * from the URL: an order number alone must not hand a stranger somebody's
 * address. lib/orders.ts returns null both for "no such order" and for "not
 * yours", so this page cannot be used to discover which numbers exist.
 *
 * A shopper who lost the cookie can earn it back at /order/lookup with the
 * number and the email or phone on the order, which is where the panel below
 * sends them.
 *
 * For a printed order this is also the proof: each job drawn as it was
 * ordered, with where the artwork goes written under it. It is drawn from the
 * order's own snapshot, so it keeps showing what was agreed even after the
 * product or its print areas change.
 */
export default function OrderPage({ params }: Props) {
  return (
    <Suspense fallback={<ReceiptSkeleton />}>
      <ReceiptBody params={params} />
    </Suspense>
  );
}

const layout =
  "grid items-start gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_20rem]";

function ReceiptSkeleton() {
  return (
    <div className="space-y-10">
      <div className={`h-32 ${skeletonClass}`} />
      <div className={`h-96 ${skeletonClass}`} />
    </div>
  );
}

/** The heading over the lines: what is true of them at this point. */
function linesHeading(order: OrderReceipt): string {
  if (!order.items.some((item) => item.prints.length > 0)) {
    return "What you ordered";
  }
  if (order.status === "CANCELLED") return "What was ordered";
  if (order.status === "SHIPPED" || order.status === "DELIVERED") {
    return "What we printed";
  }
  return "What we will print";
}

async function ReceiptBody({ params }: { params: Props["params"] }) {
  const { number } = await params;
  const [order, settings] = await Promise.all([
    getOrderReceipt(number),
    getSettings(),
  ]);

  if (!order) return <NotYours settings={settings} number={number} />;

  const { currency, locale } = settings;

  return (
    <div className="space-y-12">
      <header className="grid gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-end">
        <div className="space-y-4">
          <h1 className="reg text-5xl sm:text-6xl">
            Thank you, {order.customerName.split(" ")[0]}
          </h1>
          <p className="max-w-xl text-lg text-ink-soft">
            We have your order and will be in touch at{" "}
            <span className="break-words text-ink">{order.email}</span>.
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-sm text-ink-soft">Order number</p>
          <p className="font-display text-3xl">{order.number}</p>
          <p className="text-sm text-ink-soft">
            Keep this number. The receipt stays in this browser, and you can{" "}
            <Link href="/order/lookup" className={linkClass}>
              find it again
            </Link>{" "}
            from any other with the number and your email.
          </p>
        </div>
      </header>

      <div className={layout}>
        <section className="crop space-y-8 border border-border-subtle p-5 sm:p-8">
          <div className="space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
              <h2 className="text-3xl sm:text-4xl">{linesHeading(order)}</h2>
              <p className="flex flex-wrap items-center gap-x-5 gap-y-1">
                <StatusMark tone={statusTone(order.status)}>
                  {statusLabel(order.status)}
                </StatusMark>
                <StatusMark tone={paymentTone(order.paymentStatus)}>
                  {statusLabel(order.paymentStatus)}
                </StatusMark>
              </p>
            </div>

            <OrderSteps status={order.status} />
          </div>

          <ul className="divide-y divide-border-subtle border-y border-border-subtle">
            {order.items.map((item) => {
              const job = {
                ...item,
                tint: colorFromLabel(item.variantLabel),
              };
              const options =
                item.variantLabel && item.variantLabel !== "Default"
                  ? item.variantLabel
                  : null;

              return (
                <li key={item.id} className="space-y-5 py-6">
                  <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1">
                    <h3 className="text-2xl sm:text-3xl">{item.productName}</h3>
                    <p className="text-right">
                      <span className="font-display block text-2xl">
                        {formatMoney(item.lineTotalMinor, currency, locale)}
                      </span>
                      <span className="block text-sm text-ink-soft">
                        {item.qty} at{" "}
                        {formatMoney(item.unitPriceMinor, currency, locale)}{" "}
                        each
                      </span>
                    </p>
                  </div>

                  {/* Printed lines get their drawings large, with the side
                      and placement under each: this is the proof. A plain
                      line keeps the small picture it had in the cart. */}
                  {item.prints.length > 0 ? (
                    <div className="grid max-w-xl grid-cols-2 gap-4">
                      <JobProofs job={job} size="w-full" captions />
                    </div>
                  ) : (
                    <JobProofs job={job} size="size-24" />
                  )}

                  <JobSpec job={{ ...job, prints: [] }} options={options} />
                  <p className="text-sm text-ink-soft">SKU {item.sku}</p>
                </li>
              );
            })}
          </ul>

          <dl className="ml-auto max-w-sm space-y-2">
            <div className="flex justify-between gap-4">
              <dt className="text-ink-soft">Subtotal</dt>
              <dd>{formatMoney(order.subtotalMinor, currency, locale)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-ink-soft">Shipping</dt>
              <dd>
                {order.shippingMinor === 0
                  ? "Free"
                  : formatMoney(order.shippingMinor, currency, locale)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 border-t border-border-subtle pt-3">
              <dt className="font-semibold">
                {totalLabel(order.paymentStatus)}
              </dt>
              <dd className="font-display text-3xl">
                {formatMoney(order.totalMinor, currency, locale)}
              </dd>
            </div>
          </dl>
        </section>

        <aside className="space-y-6">
          <TrackingPanel tracking={order.tracking} />

          <div className="bar-cmyk space-y-5 bg-surface p-6">
            <div className="space-y-1">
              <h2 className="text-xl">Delivering to</h2>
              <p className="text-ink">{order.customerName}</p>
              {order.address.map((line) => (
                <p key={line} className="text-ink-soft">
                  {line}
                </p>
              ))}
              <p className="text-ink-soft">{order.phone}</p>
            </div>

            <div className="space-y-1">
              <h2 className="text-xl">Payment</h2>
              <p className="text-ink-soft">
                {order.paymentMethod === "COD"
                  ? "Cash on delivery."
                  : `${order.paymentMethod}.`}{" "}
                {order.paymentStatus === "PAID"
                  ? "Collected on delivery."
                  : order.paymentStatus === "REFUNDED"
                    ? "Refunded to you."
                    : `${formatMoney(order.totalMinor, currency, locale)} to pay on delivery.`}
              </p>
            </div>

            {order.notes ? (
              <div className="space-y-1">
                <h2 className="text-xl">Delivery notes</h2>
                {/* Customer-entered text, rendered as text and never as HTML. */}
                <p className="whitespace-pre-line break-words text-ink-soft">
                  {order.notes}
                </p>
              </div>
            ) : null}

            <div className="space-y-1">
              <h2 className="text-xl">Placed</h2>
              <p className="text-ink-soft">
                {order.placedAt.toLocaleDateString(locale, {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
              </p>
            </div>

            <p className="text-sm text-ink-soft">{settings.codNote}</p>
          </div>

          <Link href="/products" className="btn btn--ghost w-full">
            Order something else
          </Link>

          {/*
           * Offered after the order, not before it. A checkout that asks
           * somebody to make an account first is a checkout that loses
           * orders; one that says "this order is already in this browser,
           * keep it" once the order is placed costs nothing. Signing up from
           * here attaches it -- the receipt cookie is the proof, which is
           * what attachReceiptOrders() in lib/members.ts relies on.
           */}
          <p className="text-sm text-ink-soft">
            Want this order kept somewhere you can reach it from any device?{" "}
            <Link href="/account/register" className={linkClass}>
              Create an account
            </Link>{" "}
            and the orders placed in this browser come with you.
          </p>
        </aside>
      </div>
    </div>
  );
}

/**
 * Shown when the receipt cookie does not cover this order number -- including
 * when the order does not exist. The wording says nothing either way, and the
 * lookup form it offers is just as quiet about which half was wrong.
 */
function NotYours({
  settings,
  number,
}: {
  settings: StoreSettings;
  number: string;
}) {
  return (
    <div className="max-w-xl space-y-8">
      <div className="space-y-4">
        <h1 className="reg text-5xl sm:text-6xl">
          We cannot show this order here
        </h1>
        <p className="text-lg text-ink-soft">
          A receipt opens in the browser the order was placed from. Confirm the
          email or phone number on the order and we will open it in this one
          too.
        </p>
      </div>

      <OrderLookupForm defaultNumber={number} />

      {settings.supportEmail ? (
        <p className="text-sm text-ink-soft">
          Or email{" "}
          <a href={`mailto:${settings.supportEmail}`} className={linkClass}>
            {settings.supportEmail}
          </a>{" "}
          with your order number.
        </p>
      ) : null}
    </div>
  );
}
