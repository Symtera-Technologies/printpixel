import { MockupView } from "@/components/store/mockup-view";
import { colorFromLabel } from "@/lib/mockups";
import { formatMoney } from "@/lib/money";
import type { AdminOrderDetail } from "@/lib/orders-admin";
import { printLabel } from "@/lib/artwork-rules";
import type { StoreSettings } from "@/lib/settings";

/**
 * One packing slip: the sheet that goes in the box.
 *
 * A component rather than page markup because two routes print it -- one
 * order, or a batch for the morning's packing run -- and a slip that differed
 * between them would be a slip somebody has to check twice.
 *
 * Everything on it is the snapshot stored with the order, for the same reason
 * the order screen uses it: the parcel has to show what was bought, not what
 * the catalogue says today.
 *
 * It is the job sheet as well. A printed line says in words which side and
 * which placement, carries the shopper's note, and shows a small picture of
 * the product with the artwork on it -- the words are what gets followed on
 * the print floor, and the picture is what catches a job set up on the wrong
 * side before it is run.
 *
 * Black on white with no dark-mode variants: this element is a page of A4 that
 * happens to be on a screen.
 */
export function PackingSlip({
  order,
  settings,
}: {
  order: AdminOrderDetail;
  settings: StoreSettings;
}) {
  const { currency, locale } = settings;
  const money = (minor: number) => formatMoney(minor, currency, locale);
  const placed = order.placedAt.toLocaleString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  // What the courier has to come back with: only an unpaid cash order has
  // anything outstanding. Paid and refunded both collect nothing, and saying
  // so on the paper is the point -- the alternative is a driver asking for
  // money that has already changed hands.
  const toCollect =
    order.paymentMethod === "COD" && order.paymentStatus === "UNPAID"
      ? order.totalMinor
      : null;

  /**
   * One interpolated string rather than several JSX children: React separates
   * adjacent text nodes with comment markers in the HTML, and a sentence a
   * packer reads off paper should be one run of text.
   */
  const settled =
    `Nothing to collect. This order is marked ${order.paymentStatus.toLowerCase()}` +
    (order.paymentStatus === "UNPAID"
      ? `, and is paid by ${order.paymentMethod}.`
      : " -- do not take cash from the customer.");

  return (
    <article className="mx-auto max-w-[210mm] bg-white p-8 text-zinc-900 shadow-sm print:p-0 print:shadow-none">
      <header className="flex flex-wrap items-start justify-between gap-6 border-b border-zinc-300 pb-5">
        <div>
          {/* A plain <img>, not next/image: that component renders a wrapper
              and a srcset that print stylesheets fight with, and this is one
              small webp on a page whose only job is to be paper. */}
          {settings.logoPath ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={settings.logoPath}
              alt=""
              className="mb-2 h-12 w-auto object-contain"
            />
          ) : null}
          <p className="text-lg font-semibold">{settings.name}</p>
          <p className="mt-0.5 text-xs text-zinc-600">
            {[settings.phone, settings.supportEmail]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="text-right">
          <p className="text-xs font-semibold tracking-[0.18em] text-zinc-500 uppercase">
            Packing slip
          </p>
          <p className="mt-1 font-mono text-lg font-semibold">{order.number}</p>
          <p className="text-xs text-zinc-600">Placed {placed}</p>
        </div>
      </header>

      <div className="mt-6 grid gap-6 sm:grid-cols-2">
        <section>
          <h2 className="text-xs font-semibold tracking-[0.14em] text-zinc-500 uppercase">
            Deliver to
          </h2>
          <address className="mt-2 flex flex-col gap-0.5 text-sm not-italic">
            <span className="font-medium">{order.customerName}</span>
            {order.address.map((line) => (
              <span key={line}>{line}</span>
            ))}
            <span className="mt-1">{order.phone}</span>
            <span className="text-zinc-600">{order.email}</span>
          </address>
        </section>

        <section>
          <h2 className="text-xs font-semibold tracking-[0.14em] text-zinc-500 uppercase">
            This order
          </h2>
          <dl className="mt-2 flex flex-col gap-1 text-sm">
            <SlipRow
              label="Status"
              value={
                order.status.charAt(0) + order.status.slice(1).toLowerCase()
              }
            />
            <SlipRow
              label="Payment"
              value={
                order.paymentMethod === "COD"
                  ? `Cash on delivery (${order.paymentStatus.toLowerCase()})`
                  : `${order.paymentMethod} (${order.paymentStatus.toLowerCase()})`
              }
            />
            <SlipRow
              label="Units"
              value={String(
                order.items.reduce((sum, item) => sum + item.qty, 0),
              )}
            />
          </dl>
        </section>
      </div>

      {/* The picking table. Quantity first and large, because it is the one
          number that gets read wrong when a slip is scanned in a hurry. */}
      <table className="mt-6 w-full border-collapse text-sm">
        <thead>
          <tr className="border-y border-zinc-300 text-left">
            <th className="w-16 py-2 pr-3 font-medium text-zinc-600">Qty</th>
            <th className="py-2 pr-3 font-medium text-zinc-600">Item</th>
            <th className="py-2 pr-3 font-medium text-zinc-600">SKU</th>
            <th className="py-2 pr-3 text-right font-medium text-zinc-600">
              Unit
            </th>
            <th className="py-2 text-right font-medium text-zinc-600">Line</th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((item) => (
            <tr
              key={item.id}
              className="border-b border-zinc-200 align-top break-inside-avoid"
            >
              <td className="py-2.5 pr-3 text-base font-semibold">
                {item.qty}
              </td>
              <td className="py-2.5 pr-3">
                <span className="font-medium">{item.productName}</span>
                {item.variantLabel === "Default" ? null : (
                  <span className="block text-xs text-zinc-600">
                    {item.variantLabel}
                  </span>
                )}
                {/* One interpolated string per line, like the collection
                    notice below: a line read off paper is one run of text. */}
                {item.prints.map((print) => (
                  <span key={print.id} className="mt-1 block text-xs font-medium">
                    {`Print: ${printLabel(print)}`}
                  </span>
                ))}
                {/* Customer-entered text: rendered as text, never as HTML. */}
                {item.notes ? (
                  <span className="mt-1 block text-xs whitespace-pre-line">
                    {`Customer's note: ${item.notes}`}
                  </span>
                ) : null}
                {item.prints.length > 0 ? (
                  <span className="mt-2 flex flex-wrap gap-2">
                    {item.prints.map((print) => (
                      // Captioned with its side: a navy shirt's front and
                      // back are the same drawing but for the collar.
                      <span
                        key={print.id}
                        className="flex flex-col items-center gap-0.5 text-[11px] text-zinc-600"
                      >
                      <MockupView
                        mockup={item.mockup}
                        side={print.side}
                        color={colorFromLabel(item.variantLabel)}
                        prints={[
                          {
                            side: print.side,
                            src: print.previewPath,
                            x: print.x,
                            y: print.y,
                            w: print.w,
                            h: print.h,
                          },
                        ]}
                        title={printLabel(print)}
                        className="size-28 border border-zinc-300"
                      />
                      {print.sideLabel}
                      </span>
                    ))}
                  </span>
                ) : null}
              </td>
              <td className="py-2.5 pr-3 font-mono text-xs">{item.sku}</td>
              <td className="py-2.5 pr-3 text-right whitespace-nowrap">
                {money(item.unitPriceMinor)}
              </td>
              <td className="py-2.5 text-right whitespace-nowrap">
                {money(item.lineTotalMinor)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-5 flex flex-wrap justify-between gap-6">
        <div className="min-w-56 flex-1">
          {order.notes ? (
            <section className="break-inside-avoid rounded-md border border-zinc-300 p-3">
              <h2 className="text-xs font-semibold tracking-[0.14em] text-zinc-500 uppercase">
                Customer&rsquo;s delivery note
              </h2>
              {/* Customer-entered text: rendered as text, never as HTML. */}
              <p className="mt-1 text-sm whitespace-pre-line">{order.notes}</p>
            </section>
          ) : null}
        </div>

        <dl className="w-56 shrink-0 text-sm">
          <SlipRow label="Subtotal" value={money(order.subtotalMinor)} />
          <SlipRow
            label="Shipping"
            value={
              order.shippingMinor === 0 ? "Free" : money(order.shippingMinor)
            }
          />
          {order.discountMinor > 0 ? (
            <SlipRow
              label="Discount"
              value={`-${money(order.discountMinor)}`}
            />
          ) : null}
          <div className="mt-1 flex justify-between gap-3 border-t border-zinc-300 pt-1.5 font-medium">
            <dt>Order total</dt>
            <dd>{money(order.totalMinor)}</dd>
          </div>
        </dl>
      </div>

      <section className="mt-5 break-inside-avoid border-2 border-zinc-900 p-4">
        {toCollect === null ? (
          <p className="text-sm font-medium">{settled}</p>
        ) : (
          <>
            <p className="text-xs font-semibold tracking-[0.14em] text-zinc-600 uppercase">
              Collect on delivery
            </p>
            <p className="mt-1 text-2xl font-semibold">{money(toCollect)}</p>
            {settings.codNote ? (
              <p className="mt-1 text-xs text-zinc-600">{settings.codNote}</p>
            ) : null}
          </>
        )}
      </section>

      <footer className="mt-6 flex flex-wrap items-end justify-between gap-6 border-t border-zinc-300 pt-4 text-xs text-zinc-600">
        <span>
          {`Thank you for shopping with ${settings.name}. Questions about this parcel: quote ${order.number}.`}
        </span>
        {/* Paper needs somewhere to write who packed it; the order's own
            history records who moved it in the system. */}
        <span className="flex gap-6">
          <span className="w-32 border-b border-zinc-400 pb-0.5">
            Packed by
          </span>
          <span className="w-24 border-b border-zinc-400 pb-0.5">Date</span>
        </span>
      </footer>
    </article>
  );
}

function SlipRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-zinc-600">{label}</dt>
      <dd className="text-right">{value}</dd>
    </div>
  );
}
