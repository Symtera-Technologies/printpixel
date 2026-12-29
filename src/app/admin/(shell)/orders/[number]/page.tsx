import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { getSettings, type StoreSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import {
  getOrderForAdmin,
  NEXT_STATUSES,
  STATUS_ACTION_LABEL,
  type AdminOrderDetail,
} from "@/lib/orders-admin";
import { Card, secondaryButtonClass } from "@/components/ui/form";
import { MockupView } from "@/components/store/mockup-view";
import { colorFromLabel } from "@/lib/mockups";
import { printLabel } from "@/lib/artwork-rules";
import { PaymentBadge, StatusBadge } from "../badges";
import {
  NoteForm,
  PaymentActions,
  StatusActions,
  TrackingForm,
  type Choice,
} from "./order-forms";
import {
  addOrderNoteAction,
  advanceOrderAction,
  setOrderTrackingAction,
  setPaymentAction,
} from "../actions";

type Props = PageProps<"/admin/orders/[number]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { number } = await params;
  return { title: `Order ${number}` };
}

/**
 * One order, and everything that can be done to it.
 *
 * The items are the snapshot the order was placed with -- name, variant, SKU
 * and unit price as they were that day -- not a live join onto the catalogue.
 * A product renamed or repriced since must not rewrite what somebody agreed
 * to pay, and a deleted variant must not take the line with it.
 */
export default function AdminOrderPage({ params }: Props) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <Link
        href="/admin/orders"
        className="text-sm text-zinc-500 hover:underline dark:text-zinc-400"
      >
        &larr; All orders
      </Link>

      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <OrderBody params={params} />
      </Suspense>
    </div>
  );
}

async function OrderBody({ params }: { params: Props["params"] }) {
  await requireAdmin();

  const { number } = await params;
  const [order, settings] = await Promise.all([
    getOrderForAdmin(number),
    getSettings(),
  ]);

  if (!order) notFound();

  const { currency, locale } = settings;
  const money = (minor: number) => formatMoney(minor, currency, locale);

  // The legal moves, straight from the transition map the server enforces, so
  // a button can never offer something the action will refuse.
  const statusChoices: Choice[] = NEXT_STATUSES[order.status].map((next) => ({
    value: next,
    label: STATUS_ACTION_LABEL[next],
    danger: next === "CANCELLED",
    confirm:
      next === "CANCELLED"
        ? `Cancel ${order.number}? Any stock it reserved goes back on sale.`
        : undefined,
  }));

  const paymentChoices: Choice[] =
    order.paymentStatus === "UNPAID"
      ? [{ value: "PAID", label: "Record cash collected" }]
      : order.paymentStatus === "PAID"
        ? [
            {
              value: "REFUNDED",
              label: "Mark refunded",
              danger: true,
              confirm: `Mark ${order.number} refunded? This records the money going back; it does not restock anything.`,
            },
          ]
        : [
            // Refunded is not the end of the line: "Mark refunded" sits one
            // button away from "Record cash collected", so the way back from
            // pressing the wrong one has to be here. See setOrderPayment().
            {
              value: "PAID",
              label: "Withdraw the refund",
              confirm: `Withdraw the refund on ${order.number}? It goes back to being paid, and the history keeps both entries.`,
            },
          ];

  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-mono text-lg font-semibold text-zinc-900 dark:text-zinc-50">
            {order.number}
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Placed{" "}
            {order.placedAt.toLocaleString(locale, {
              day: "numeric",
              month: "long",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}{" "}
            · {order.paymentMethod === "COD" ? "Cash on delivery" : order.paymentMethod}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={order.status} />
          <PaymentBadge payment={order.paymentStatus} />
        </div>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="flex flex-col gap-6">
          <Card
            title="What was ordered"
            description="Snapshotted when the order was placed, not read from the catalogue now."
          >
            <ul className="flex flex-col divide-y divide-zinc-200 dark:divide-zinc-800">
              {order.items.map((item) => {
                // The garment's colour, read from "L / Navy" the way the shop
                // window read it when the shopper was looking at this job.
                const tint = colorFromLabel(item.variantLabel);
                const placed = item.prints.map((print) => ({
                  side: print.side,
                  src: print.previewPath,
                  x: print.x,
                  y: print.y,
                  w: print.w,
                  h: print.h,
                }));

                return (
                <li
                  key={item.id}
                  className="flex flex-wrap gap-3 py-3 first:pt-0"
                >
                  <div className="size-12 shrink-0 overflow-hidden rounded-md bg-zinc-100 dark:bg-zinc-800">
                    {item.imagePath ? (
                      <Image
                        src={item.imagePath}
                        alt=""
                        width={48}
                        height={48}
                        className="size-12 object-cover"
                      />
                    ) : item.mockup ? (
                      <MockupView
                        mockup={item.mockup}
                        color={tint}
                        className="size-12"
                      />
                    ) : null}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-zinc-900 dark:text-zinc-50">
                      {item.productName}
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {item.variantLabel !== "Default"
                        ? `${item.variantLabel} · `
                        : ""}
                      SKU {item.sku} · {money(item.unitPriceMinor)} ×{" "}
                      {item.qty}
                      {item.variantId === null
                        ? " · variant since deleted"
                        : ""}
                    </p>
                  </div>
                  <p className="shrink-0 text-sm font-medium text-zinc-900 dark:text-zinc-50">
                    {money(item.lineTotalMinor)}
                  </p>

                    {/* The job: what goes on the press, where on the product,
                        and anything the shopper said about it. Everything
                        here is the copy taken when the order was placed. Its
                        own row under the line, so it has the card's width
                        on a phone instead of the sliver beside the price. */}
                    {item.prints.length > 0 || item.notes ? (
                      <div className="basis-full rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
                        <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                          To print
                        </p>

                        {item.prints.length > 0 ? (
                          <ul className="mt-2 flex flex-wrap gap-4">
                            {item.prints.map((print) => {
                              // The shopper's own words for it, so the
                              // admin and the receipt name a job alike.
                              const where = printLabel(print);
                              return (
                                <li key={print.id} className="w-36 sm:w-40">
                                  <MockupView
                                    mockup={item.mockup}
                                    side={print.side}
                                    color={tint}
                                    prints={placed}
                                    title={`${item.productName}, artwork: ${where}`}
                                    className="aspect-square w-full rounded-md bg-zinc-100 dark:bg-zinc-800"
                                  />
                                  <p className="mt-1.5 text-sm font-medium text-zinc-900 dark:text-zinc-50">
                                    {where}
                                  </p>
                                  {print.artwork ? (
                                    <>
                                      {/* Customer-chosen file name: text only. */}
                                      <p className="text-xs break-words text-zinc-500 dark:text-zinc-400">
                                        {`${print.artwork.originalName}, ${print.artwork.width} x ${print.artwork.height} px`}
                                      </p>
                                      {/* A plain link to a route handler: it
                                          downloads with scripting off, and
                                          next/link would try to prefetch a
                                          file. */}
                                      <a
                                        href={`/admin/orders/${order.number}/artwork/${print.id}`}
                                        download
                                        className="mt-1 inline-block text-sm font-medium text-zinc-900 underline underline-offset-2 hover:text-zinc-600 dark:text-zinc-100 dark:hover:text-zinc-300"
                                      >
                                        Download original
                                        <span className="sr-only">{` for ${where}`}</span>
                                      </a>
                                    </>
                                  ) : (
                                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                                      The original file is no longer stored.
                                    </p>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        ) : null}

                        {item.notes ? (
                          <div className={item.prints.length > 0 ? "mt-3" : "mt-2"}>
                            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                              Customer&rsquo;s note for the print room
                            </p>
                            {/* Customer-entered text: rendered as text, never as HTML. */}
                            <p className="mt-1 text-sm whitespace-pre-line text-zinc-700 dark:text-zinc-300">
                              {item.notes}
                            </p>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                </li>
                );
              })}
            </ul>

            <dl className="mt-4 flex flex-col gap-1.5 border-t border-zinc-200 pt-4 text-sm dark:border-zinc-800">
              <Row label="Subtotal" value={money(order.subtotalMinor)} />
              <Row
                label="Shipping"
                value={
                  order.shippingMinor === 0
                    ? "Free"
                    : money(order.shippingMinor)
                }
              />
              {order.discountMinor > 0 ? (
                <Row label="Discount" value={`-${money(order.discountMinor)}`} />
              ) : null}
              <div className="flex justify-between gap-4 border-t border-zinc-200 pt-1.5 text-base font-medium text-zinc-900 dark:border-zinc-800 dark:text-zinc-50">
                <dt>
                  {order.paymentStatus === "PAID" ? "Collected" : "To collect"}
                </dt>
                <dd>{money(order.totalMinor)}</dd>
              </div>
            </dl>
          </Card>

          <Card
            title="History"
            description="Every change, and who made it."
          >
            <ol className="flex flex-col gap-3">
              {order.events.map((event) => (
                <li key={event.id} className="flex gap-3 text-sm">
                  <span className="w-28 shrink-0 text-xs text-zinc-500 dark:text-zinc-400">
                    {event.createdAt.toLocaleString(locale, {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  <span className="min-w-0">
                    <span className="mr-2 font-mono text-xs text-zinc-400">
                      {event.type}
                    </span>
                    <span className="text-zinc-700 dark:text-zinc-300">
                      {event.message}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
            <div className="mt-4 border-t border-zinc-200 pt-4 dark:border-zinc-800">
              <NoteForm action={addOrderNoteAction.bind(null, order.number)} />
            </div>
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          <Card title="Fulfilment">
            <StatusActions
              action={advanceOrderAction.bind(null, order.number)}
              options={statusChoices}
            />
            <Stamps order={order} settings={settings} />
            <Link
              href={`/admin/orders/${order.number}/slip`}
              className={`${secondaryButtonClass} mt-4 w-full`}
            >
              Packing slip
            </Link>
          </Card>

          <Card
            title="Payment"
            description="Cash on delivery: the money arrives with the courier, not before."
          >
            <PaymentActions
              action={setPaymentAction.bind(null, order.number)}
              options={paymentChoices}
            />
          </Card>

          <Card
            title="Tracking"
            description="What the courier gave you. The customer sees it as soon as it is saved."
          >
            <TrackingForm
              action={setOrderTrackingAction.bind(null, order.number)}
              initial={{
                carrier: order.trackingCarrier ?? "",
                number: order.trackingNumber ?? "",
                url: order.trackingUrl ?? "",
              }}
            />
          </Card>

          <Card title="Deliver to">
            <address className="flex flex-col gap-0.5 text-sm not-italic text-zinc-600 dark:text-zinc-400">
              <span className="font-medium text-zinc-900 dark:text-zinc-50">
                {order.customerName}
              </span>
              {order.address.map((line) => (
                <span key={line}>{line}</span>
              ))}
              <a
                href={`tel:${order.phone}`}
                className="mt-1 underline underline-offset-2 hover:text-zinc-900 dark:hover:text-zinc-100"
              >
                {order.phone}
              </a>
              <a
                href={`mailto:${order.email}`}
                className="underline underline-offset-2 hover:text-zinc-900 dark:hover:text-zinc-100"
              >
                {order.email}
              </a>
            </address>

            {order.notes ? (
              <div className="mt-4 border-t border-zinc-200 pt-3 dark:border-zinc-800">
                <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  Customer&rsquo;s delivery note
                </p>
                {/* Customer-entered text: rendered as text, never as HTML. */}
                <p className="mt-1 whitespace-pre-line text-sm text-zinc-700 dark:text-zinc-300">
                  {order.notes}
                </p>
              </div>
            ) : null}
          </Card>
        </div>
      </div>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 text-zinc-600 dark:text-zinc-400">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** The timestamps the transitions stamped, where they exist. */
function Stamps({
  order,
  settings,
}: {
  order: AdminOrderDetail;
  settings: StoreSettings;
}) {
  const stamps: { label: string; at: Date }[] = [
    { label: "Shipped", at: order.shippedAt },
    { label: "Delivered", at: order.deliveredAt },
    { label: "Paid", at: order.paidAt },
    { label: "Cancelled", at: order.cancelledAt },
  ].filter((entry): entry is { label: string; at: Date } => entry.at !== null);

  if (stamps.length === 0) return null;

  return (
    <dl className="mt-4 flex flex-col gap-1 border-t border-zinc-200 pt-3 text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
      {stamps.map((stamp) => (
        <div key={stamp.label} className="flex justify-between gap-3">
          <dt>{stamp.label}</dt>
          <dd>
            {stamp.at.toLocaleDateString(settings.locale, {
              day: "numeric",
              month: "short",
              year: "numeric",
            })}
          </dd>
        </div>
      ))}
    </dl>
  );
}
