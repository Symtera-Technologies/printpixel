import Image from "next/image";
import { clsx } from "clsx";
import { MockupView } from "@/components/store/mockup-view";
import { printLabel } from "@/lib/artwork-rules";

/**
 * A print job as the shopper sees it, drawn the same way in the cart, at
 * checkout and on the receipt: the product with the artwork where it will be
 * printed, and the same words for where that is.
 *
 * The three screens are the three times somebody checks a job before it goes
 * to press. If the cart said "Front, centre chest" beside one picture and the
 * receipt said something else beside another, they would be right to wonder
 * which one the print room got.
 *
 * Server-safe, like MockupView: no hooks and no "use client".
 */

export type JobPrint = {
  side: string;
  sideLabel: string;
  placement: string;
  x: number;
  y: number;
  w: number;
  h: number;
  previewPath: string;
};

export type Job = {
  productName: string;
  /** Key of MOCKUPS; null for a product sold as it is. */
  mockup: string | null;
  /** #rrggbb for the drawing, from the variant's colour; null for none. */
  tint: string | null;
  imagePath: string | null;
  notes: string | null;
  prints: JobPrint[];
};

/** A link inside a sentence, or standing alone under a list. */
export const linkClass =
  "text-ink underline decoration-accent decoration-2 underline-offset-4 transition-colors hover:text-accent";

/** A panel that holds its place while the cart or order loads. */
export const skeletonClass =
  "animate-pulse border border-border-subtle bg-surface motion-reduce:animate-none";

// A raised tile behind each drawing, so a black garment still has an edge on a
// black page. `shrink-0` and a fixed size reserve the space before the artwork
// arrives, so nothing moves when it does.
const tileClass = "block aspect-square shrink-0 bg-surface-raised";

/**
 * The pictures of a job: one drawing per printed side, in side order.
 *
 * A line with no artwork falls back to the product's photo, then to its bare
 * mockup, then to an empty tile -- in every case the same box, so a cart of
 * mixed lines stays in one column.
 *
 * `captions` puts the side and placement under each drawing. The receipt uses
 * it; the cart and checkout say the same thing in the job's details instead,
 * where there is room for it beside small pictures.
 */
export function JobProofs({
  job,
  size,
  captions = false,
}: {
  job: Job;
  /** Tailwind size for one tile: "size-24", "w-full" ... */
  size: string;
  captions?: boolean;
}) {
  if (job.prints.length === 0) {
    return job.imagePath ? (
      <span className={clsx(tileClass, size, "relative overflow-hidden")}>
        <Image
          src={job.imagePath}
          alt=""
          fill
          sizes="160px"
          className="object-cover"
        />
      </span>
    ) : job.mockup ? (
      <MockupView
        mockup={job.mockup}
        color={job.tint}
        className={clsx(tileClass, size)}
      />
    ) : (
      <span className={clsx(tileClass, size)} />
    );
  }

  return (
    <>
      {job.prints.map((print) => (
        <figure key={print.side} className={captions ? size : undefined}>
          <MockupView
            mockup={job.mockup}
            side={print.side}
            color={job.tint}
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
            className={clsx(tileClass, captions ? "w-full" : size)}
            title={`${job.productName} with your artwork: ${printLabel(print)}`}
          />
          {captions ? (
            <figcaption className="mt-2 text-sm text-ink-soft">
              {printLabel(print)}
            </figcaption>
          ) : null}
        </figure>
      ))}
    </>
  );
}

/**
 * What the print room will be told about a line: the options, where each
 * piece of artwork goes, and the shopper's note. Renders nothing for a plain
 * product with nothing to say.
 */
export function JobSpec({
  job,
  options,
  className,
}: {
  job: Job;
  /** The variant label, or null for a product with no options. */
  options: string | null;
  className?: string;
}) {
  if (!options && job.prints.length === 0 && !job.notes) return null;

  const row = "grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3";

  return (
    <dl className={clsx("space-y-1.5 text-sm", className)}>
      {options ? (
        <div className={row}>
          <dt className="text-ink-soft">Options</dt>
          <dd className="text-ink">{options}</dd>
        </div>
      ) : null}
      {job.prints.length > 0 ? (
        <div className={row}>
          <dt className="text-ink-soft">Print</dt>
          <dd className="text-ink">
            {job.prints.map((print) => (
              <span key={print.side} className="block">
                {printLabel(print)}
              </span>
            ))}
          </dd>
        </div>
      ) : null}
      {job.notes ? (
        <div className={row}>
          <dt className="text-ink-soft">Note</dt>
          {/* The shopper's own text, rendered as text and never as HTML. */}
          <dd className="whitespace-pre-line break-words text-ink">
            {job.notes}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}
