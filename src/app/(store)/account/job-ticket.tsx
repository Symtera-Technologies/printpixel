import type { ReactNode } from "react";
import { clsx } from "clsx";
import { MockupView } from "@/components/store/mockup-view";
import { Badge } from "@/components/ui/form";
import {
  paymentTone,
  statusLabel,
  statusTone,
} from "@/components/store/order-progress";
import { colorFromLabel } from "@/lib/mockups";
import type { MemberOrderPrint, MemberPrintedLine } from "@/lib/members";

/**
 * The account area's share of the print vernacular: the job ticket an order
 * sits on, the ink bar that says how far it has got, and the drawings of what
 * was printed where.
 *
 * Server-safe, like MockupView itself: no hooks, no "use client".
 */

/** A sheet with crop marks at its corners: an order, or the form that finds one. */
export function Ticket({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx("crop border border-border-subtle", className)}>
      {children}
    </div>
  );
}

/** A plain bordered sheet, for the screens that are not about one order. */
export function Sheet({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={clsx("border border-border-subtle", className)}
    >
      {children}
    </section>
  );
}

const STAGES = ["PENDING", "CONFIRMED", "PACKED", "SHIPPED", "DELIVERED"];

// Cyan, magenta, yellow, then paper twice: key is black, and black on a black
// sheet is no mark at all.
const STAGE_INKS = [
  "bg-cyan",
  "bg-magenta",
  "bg-yellow",
  "bg-paper",
  "bg-paper",
];

/**
 * How far an order has got, as a colour bar that fills one ink per stage.
 *
 * Decorative on purpose: the word beside it is the status, so the bar is
 * hidden from a screen reader and colour is never the only thing saying it.
 * The list uses this where the order's own page uses the full OrderSteps.
 */
function InkBar({ status }: { status: string }) {
  // An unknown status lights the first segment, as OrderSteps does.
  const reached = Math.max(0, STAGES.indexOf(status));

  return (
    <span aria-hidden className="flex h-2.5 w-28 shrink-0 gap-0.5">
      {STAGES.map((stage, index) => (
        <span
          key={stage}
          className={clsx(
            "flex-1",
            index <= reached ? STAGE_INKS[index] : "bg-border-subtle",
          )}
        />
      ))}
    </span>
  );
}

/**
 * Order and payment state as the shared badges, toned by the same functions
 * the receipt uses, so the two screens that show one order cannot disagree.
 */
export function OrderBadges({
  status,
  paymentStatus,
}: {
  status?: string;
  paymentStatus?: string;
}) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      {status ? (
        <Badge tone={statusTone(status)}>{statusLabel(status)}</Badge>
      ) : null}
      {paymentStatus ? (
        <Badge tone={paymentTone(paymentStatus)}>
          {statusLabel(paymentStatus)}
        </Badge>
      ) : null}
    </span>
  );
}

/**
 * An order's progress for a row in a list: the ink bar and the word. A
 * cancelled order gets the badge instead, because cancellation is an exit and
 * not a stage a bar could be part-way to.
 */
export function OrderProgress({ status }: { status: string }) {
  if (status === "CANCELLED") return <OrderBadges status={status} />;

  return (
    <span className="inline-flex items-center gap-3 text-sm font-semibold text-ink">
      <InkBar status={status} />
      {statusLabel(status)}
    </span>
  );
}

/** One printed side: the product drawn in the variant's colour with the
 *  artwork in the rectangle the shopper chose. */
function PrintedSide({
  line,
  print,
  className,
  title,
}: {
  line: MemberPrintedLine;
  print: MemberOrderPrint;
  className: string;
  title?: string;
}) {
  return (
    <MockupView
      mockup={line.mockup}
      side={print.side}
      color={colorFromLabel(line.variantLabel)}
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
      // A raised tile behind the drawing, so a black garment still has an
      // edge on a black page.
      className={clsx("aspect-square bg-surface-raised", className)}
      title={title}
    />
  );
}

/** Every printed side of a line, each captioned with its side and placement. */
export function PrintedSides({ line }: { line: MemberPrintedLine }) {
  return (
    <ul className="flex flex-wrap gap-4">
      {line.prints.map((print) => (
        <li key={print.id} className="w-[calc(50%-0.5rem)] max-w-44">
          <figure>
            <PrintedSide line={line} print={print} className="w-full" />
            <figcaption className="mt-2 text-sm">
              <span className="block font-semibold text-ink">
                {print.sideLabel}
              </span>
              <span className="block text-ink-soft">{print.placement}</span>
            </figcaption>
          </figure>
        </li>
      ))}
    </ul>
  );
}

/** The same job at a glance, for a list of orders: small drawings, and the
 *  placements in a sentence beside them. */
export function PrintedSummary({ lines }: { lines: MemberPrintedLine[] }) {
  if (lines.length === 0) return null;

  return (
    <ul className="space-y-3">
      {lines.map((line) => (
        <li key={line.id} className="flex items-center gap-3">
          <span className="flex shrink-0 gap-1.5">
            {line.prints.map((print) => (
              <PrintedSide
                key={print.id}
                line={line}
                print={print}
                className="size-14"
                title={`${line.productName}, ${print.sideLabel.toLowerCase()}`}
              />
            ))}
          </span>
          <span className="min-w-0 text-sm">
            <span className="block truncate font-semibold text-ink">
              {line.productName}
            </span>
            <span className="block text-ink-soft">
              {line.prints
                .map((print) => `${print.sideLabel}: ${print.placement}`)
                .join(", ")}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The three screens that are one form each -- sign in, sign up, find an order.
 *
 * Words on the left and the form's sheet on the right; on a phone the form
 * comes straight after the heading, ahead of the small print, because the
 * form is what the person came for.
 */
export function FormPage({
  title,
  lead,
  form,
  children,
}: {
  title: string;
  lead: string;
  form: ReactNode;
  /** The small print: where else to go from here. */
  children: ReactNode;
}) {
  return (
    <div className="grid gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-[auto_1fr]">
      <header className="space-y-5">
        <h1 className="reg text-5xl sm:text-6xl">
          {title}
        </h1>
        <p className="max-w-md text-lg text-ink-soft">{lead}</p>
      </header>

      <Ticket className="p-6 sm:p-8 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
        {form}
      </Ticket>

      <div className="max-w-md space-y-3 text-sm text-ink-soft lg:col-start-1 lg:row-start-2">
        {children}
      </div>
    </div>
  );
}
