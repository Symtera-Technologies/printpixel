import { formatMoney } from "@/lib/money";
import { breakFor, priceAfter, type PriceBreak } from "@/lib/price-breaks";

/**
 * A product's quantity breaks, with what each makes one unit cost.
 *
 * Beside the quantity box, because that is where the question "what if I
 * ordered a few more?" is asked. The break the typed quantity has reached is
 * marked; a page rendered on the server passes no quantity and marks none.
 * Draws nothing for a product with no breaks.
 */
export function BulkPrices({
  breaks,
  priceMinor,
  qty = 0,
  currency,
  locale,
}: {
  breaks: PriceBreak[];
  /** The chosen variant's price before any break. */
  priceMinor: number;
  qty?: number;
  currency: string;
  locale: string;
}) {
  if (breaks.length === 0) return null;
  const earned = breakFor(qty, breaks);

  return (
    <div className="space-y-2">
      <table className="w-full text-[.9375rem]">
        <caption className="pb-2 text-left text-base font-bold text-ink">
          Order more, pay less
        </caption>
        <tbody>
          {breaks.map((step) => {
            const on = step === earned;
            return (
              <tr
                key={step.minQty}
                // The mark is a bar of ink and the words "your price", so the
                // colour is never the only thing saying it.
                className={
                  on
                    ? "border-l-4 border-cyan bg-surface text-ink"
                    : "border-l-4 border-border-subtle text-ink-soft"
                }
              >
                <th
                  scope="row"
                  className="whitespace-nowrap py-2 pl-3 pr-4 text-left font-semibold"
                >
                  {step.minQty.toLocaleString(locale)} or more
                </th>
                <td className="whitespace-nowrap py-2 pr-4">
                  {step.percentOff}% off
                </td>
                <td className="py-2 pr-3 text-right tabular-nums">
                  <span className="whitespace-nowrap">
                    {formatMoney(priceAfter(priceMinor, step), currency, locale)}{" "}
                    each
                  </span>
                  {on ? (
                    <span className="block text-sm font-semibold">your price</span>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-sm text-ink-soft">
        Every size and design of this product in your cart counts towards the
        quantity.
      </p>
    </div>
  );
}
