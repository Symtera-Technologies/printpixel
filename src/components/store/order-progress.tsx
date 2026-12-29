import { clsx } from "clsx";
import type { OrderTracking } from "@/lib/orders";

/**
 * How an order's progress is shown to the customer: the step it has reached,
 * and whatever the courier has told the shop.
 *
 * Shared by the receipt page and the member portal so the two cannot drift --
 * the same order looked at from two URLs should not appear to be in two
 * different states.
 */

/** PENDING -> Pending, for an enum a customer reads. */
export function statusLabel(status: string): string {
  return status.charAt(0) + status.slice(1).toLowerCase();
}

/**
 * What each step means, in the customer's terms rather than the warehouse's.
 * "Packed" is a fact about a parcel; "ready to send" is what it means to the
 * person waiting for it.
 */
const STEPS = [
  { status: "PENDING", label: "Placed", note: "We have your order." },
  { status: "CONFIRMED", label: "Confirmed", note: "Checked and accepted." },
  { status: "PACKED", label: "Packed", note: "Ready to send." },
  { status: "SHIPPED", label: "Shipped", note: "On its way to you." },
  { status: "DELIVERED", label: "Delivered", note: "Signed for." },
] as const;

// Cyan, magenta, yellow, then paper: key is black, and black on a black sheet
// is no mark at all. The same order of inks as the account area's order list.
const STEP_INKS = ["bg-cyan", "bg-magenta", "bg-yellow", "bg-paper", "bg-paper"];

export function statusTone(
  status: string,
): "green" | "amber" | "red" | "neutral" {
  if (status === "DELIVERED") return "green";
  if (status === "CANCELLED") return "red";
  if (status === "SHIPPED") return "amber";
  return "neutral";
}

export function paymentTone(
  paymentStatus: string,
): "green" | "amber" | "red" | "neutral" {
  if (paymentStatus === "PAID") return "green";
  if (paymentStatus === "REFUNDED") return "neutral";
  return "amber";
}

/**
 * What to call the total, given what has actually been paid.
 *
 * It lives here, next to the badges, because two different screens show the
 * same order -- the receipt a guest gets and the order detail inside the
 * member portal -- and they must not disagree about money. They did: the
 * receipt said "Due on delivery" whatever had happened, so an order whose
 * cash the courier had already collected still told the customer they owed
 * the full amount, while the portal said "Paid".
 *
 * Refunded gets its own word rather than falling back to "due", which would
 * be the same bug the other way round: asking somebody to pay again for an
 * order they have been refunded for.
 */
export function totalLabel(paymentStatus: string): string {
  if (paymentStatus === "PAID") return "Paid";
  if (paymentStatus === "REFUNDED") return "Refunded";
  return "Due on delivery";
}

/**
 * The five steps, with the ones already passed filled in.
 *
 * A cancelled order gets a sentence instead of a trail. Drawing it half-lit
 * with a red cap would imply the remaining steps are still coming, and they
 * are not: cancellation is an exit, not a stage. See NEXT_STATUSES in
 * lib/orders-admin.ts.
 */
export function OrderSteps({ status }: { status: string }) {
  if (status === "CANCELLED") {
    return (
      <p className="border-l-4 border-magenta bg-surface px-4 py-3 text-ink">
        This order was cancelled. Nothing will be delivered, and nothing will
        be collected for it.
      </p>
    );
  }

  const reached = STEPS.findIndex((step) => step.status === status);
  // An unknown status is treated as the first step rather than as none of
  // them: a trail with nothing lit looks like a bug to the person reading it.
  const current = reached === -1 ? 0 : reached;

  return (
    <ol className="grid gap-x-1 gap-y-3 sm:grid-cols-5">
      {STEPS.map((step, index) => {
        const done = index <= current;
        const isCurrent = index === current;

        return (
          <li
            key={step.status}
            aria-current={isCurrent ? "step" : undefined}
            className="flex gap-3 sm:flex-col sm:gap-2"
          >
            {/* The colour bar a press sheet carries along its edge, laid down
                one ink per stage. Decorative: the words beside it carry the
                state, so colour is never the only thing saying it. */}
            <span
              aria-hidden
              className={clsx(
                "mt-1.5 h-2.5 w-8 shrink-0 sm:mt-0 sm:w-full",
                done ? STEP_INKS[index] : "bg-border-subtle",
              )}
            />
            <span className="min-w-0">
              <span
                className={clsx(
                  "block text-sm",
                  done ? "font-semibold text-ink" : "text-ink-soft",
                )}
              >
                {step.label}
                {done && !isCurrent ? (
                  <span className="sr-only"> (done)</span>
                ) : null}
              </span>
              {/* Only the step the order is actually on explains itself. Five
                  explanations at once is a paragraph, not a status. */}
              {isCurrent ? (
                <span className="block text-sm text-ink-soft">{step.note}</span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * An order or payment state as a word with a square of ink beside it.
 *
 * The receipt's own mark, in the palette the storefront has: cyan for done,
 * yellow for on its way or still to pay, magenta for cancelled, paper for
 * everything in between. The word is the status; the square only helps the
 * eye find it.
 */
export function StatusMark({
  tone,
  children,
}: {
  tone: "green" | "amber" | "red" | "neutral";
  children: React.ReactNode;
}) {
  const ink = {
    green: "bg-cyan",
    amber: "bg-yellow",
    red: "bg-magenta",
    neutral: "bg-paper",
  }[tone];

  return (
    <span className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
      <span aria-hidden className={clsx("size-2.5 shrink-0", ink)} />
      {children}
    </span>
  );
}

/**
 * What the courier gave the shop.
 *
 * Renders nothing when there is nothing to say, which is the usual state of
 * an order that has not shipped. The link is `rel="nofollow noopener"` and
 * opens in a new tab -- it is a third party's site, and the person is in the
 * middle of checking on a parcel.
 */
export function TrackingPanel({
  tracking,
  className,
}: {
  tracking: OrderTracking;
  className?: string;
}) {
  if (!tracking.carrier && !tracking.number && !tracking.url) return null;

  return (
    <div
      className={clsx(
        "space-y-1 border-l-4 border-yellow bg-surface px-4 py-3",
        className,
      )}
    >
      <p className="text-sm font-semibold text-ink">Tracking</p>
      {tracking.carrier ? (
        <p className="text-ink-soft">{tracking.carrier}</p>
      ) : null}
      {tracking.number ? (
        <p className="break-all text-ink">{tracking.number}</p>
      ) : null}
      {tracking.url ? (
        <p>
          <a
            href={tracking.url}
            rel="nofollow noopener"
            target="_blank"
            className="inline-flex min-h-11 items-center text-ink underline decoration-accent decoration-2 underline-offset-4 transition-colors hover:text-accent"
          >
            Track this parcel
          </a>
        </p>
      ) : null}
    </div>
  );
}
