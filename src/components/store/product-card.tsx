import Image from "next/image";
import Link from "next/link";
import type { CSSProperties } from "react";
import type { ProductCard as Card } from "@/lib/catalog";
import { formatMoney } from "@/lib/money";
import { MockupView } from "./mockup-view";
import { RatingSummary } from "./stars";

/**
 * The catalogue grid is a gang-run press sheet: every product is a piece laid
 * out on it, with crop marks at the four corners of its cell. The marks belong
 * to the sheet and stay put; the piece is what lifts and leans.
 *
 * The lean is CSS only. Nine invisible zones sit over each piece, and the one
 * under the pointer sets two angles the face reads, so the piece turns to face
 * the cursor with no script. The zones are siblings of the face rather than
 * part of it: a zone that moved with the tilt would slide out from under the
 * pointer and the piece would flicker between two angles.
 */

/** The fixed sheet geometry, shared with the skeleton so nothing moves on load. */
export const SHEET_GRID =
  "grid grid-cols-2 gap-(--gap) p-(--gap) [--gap:clamp(1.4rem,2.6vw,2.25rem)] max-sm:px-1.5 lg:grid-cols-4";

/** One ink per piece, in press order, for its crop marks and underline. */
const INKS = ["#00aeef", "#ec008c", "#ffed00"];

const TICK =
  "absolute size-0 before:absolute before:h-px before:w-[.65rem] before:bg-current after:absolute after:h-[.65rem] after:w-px after:bg-current";

// Each tick starts .3rem clear of the corner and runs outward along the trim
// line, as on a real sheet: a mark that touched the piece would print on it.
const CORNERS = [
  "left-0 top-0 before:right-[.3rem] before:top-0 after:bottom-[.3rem] after:left-0",
  "right-0 top-0 before:left-[.3rem] before:top-0 after:bottom-[.3rem] after:right-0",
  "bottom-0 left-0 before:right-[.3rem] before:bottom-0 after:left-0 after:top-[.3rem]",
  "bottom-0 right-0 before:left-[.3rem] before:bottom-0 after:right-0 after:top-[.3rem]",
];

export function CropMarks({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={className}>
      {CORNERS.map((corner) => (
        <span key={corner} className={`${TICK} ${corner}`} />
      ))}
    </span>
  );
}

// Row and column of each zone. The middle of each axis sets nothing, so the
// centre of a piece faces straight out.
const ZONES = ["zt", "", "zb"].flatMap((row) =>
  ["zl", "", "zr"].map((column) => `${row} ${column}`.trim()),
);

export function ProductCard({
  product,
  currency,
  locale,
  priority = false,
  showBrand = false,
  showRating = true,
}: {
  product: Card;
  currency: string;
  locale: string;
  priority?: boolean;
  /** Reserve a line for the maker. The grid turns it on when any piece has one. */
  showBrand?: boolean;
  /** Reserve the rating line. Off when nothing in the grid is reviewed. */
  showRating?: boolean;
}) {
  // A made-to-order product has no stock to be out of.
  const soldOut = product.trackInventory && product.totalStock <= 0;
  // Only a compare-at ABOVE the asking price is a saving.
  const onSale =
    product.compareAtMinor !== null &&
    product.compareAtMinor > product.minPriceMinor;
  const discount =
    onSale && product.compareAtMinor !== null
      ? Math.round(
          ((product.compareAtMinor - product.minPriceMinor) /
            product.compareAtMinor) *
            100,
        )
      : null;
  const spread = product.maxPriceMinor > product.minPriceMinor;

  return (
    <article className="h-full">
      <Link
        href={`/products/${product.slug}`}
        className="group/piece relative block h-full perspective-[56rem] has-[.zb:hover]:[--rx:-7deg] has-[.zl:hover]:[--ry:-9deg] has-[.zr:hover]:[--ry:9deg] has-[.zt:hover]:[--rx:7deg]"
      >
        {/* Only where there is a pointer to lean toward, and only when motion
            is welcome. Everywhere else the piece simply lies flat. */}
        <span
          aria-hidden="true"
          className="absolute inset-0 z-10 hidden grid-cols-3 grid-rows-3 motion-safe:[@media(hover:hover)_and_(pointer:fine)]:grid"
        >
          {ZONES.map((zone, index) => (
            <span key={index} className={zone} />
          ))}
        </span>

        <span className="flex h-full transform-[rotateX(var(--rx,0deg))_rotateY(var(--ry,0deg))] flex-col transition-transform duration-500 ease-[cubic-bezier(.2,.7,.2,1)] motion-reduce:transition-none">
          <span className="relative block aspect-square bg-surface">
            {product.imagePath ? (
              <Image
                src={product.imagePath}
                alt={product.imageAlt ?? product.name}
                fill
                // Two columns up to the large breakpoint, four after it.
                sizes="(min-width: 1024px) 25vw, 50vw"
                className="object-cover"
                priority={priority}
              />
            ) : (
              <MockupView
                mockup={product.mockup}
                className="absolute inset-0 size-full"
              />
            )}

            {discount !== null && !soldOut ? (
              <span className="absolute left-0 top-0 bg-yellow px-2 py-1 text-sm font-bold text-black">
                Save {discount}%
              </span>
            ) : null}

            {soldOut ? (
              <span className="absolute inset-x-0 bottom-0 bg-paper py-1.5 text-center text-sm font-bold text-black">
                Sold out
              </span>
            ) : null}
          </span>

          <span className="flex flex-1 flex-col pb-2 pt-4">
            {showBrand ? (
              <span className="block h-5 truncate text-sm leading-5 text-ink-soft">
                {product.brandName ?? ""}
              </span>
            ) : null}

            {/* Two lines reserved, so a short name and a long one leave the
                price on the same line across a row. */}
            <h3 className="line-clamp-2 pb-1 font-display text-[clamp(1.25rem,1.9vw,1.625rem)] leading-[1.05] font-extrabold tracking-[-.012em] text-ink [font-stretch:75%]">
              <span className="bg-linear-to-r from-(--spot) to-(--spot) bg-size-[0_3px] bg-bottom-left bg-no-repeat pb-1 transition-[background-size] duration-300 group-hover/piece:bg-size-[100%_3px] group-focus-visible/piece:bg-size-[100%_3px]">
                {product.name}
              </span>
            </h3>

            {showRating ? (
              <span className="mt-1.5 flex h-5 items-center">
                <RatingSummary
                  average={product.ratingAverage}
                  count={product.ratingCount}
                />
              </span>
            ) : null}

            <span className="mt-auto block pt-2 text-ink max-sm:text-[.9375rem]">
              {spread ? "From " : ""}
              <span className="font-bold">
                {formatMoney(product.minPriceMinor, currency, locale)}
              </span>{" "}
              each
              {onSale && product.compareAtMinor !== null ? (
                <>
                  {" "}
                  <s className="text-ink-soft">
                    {formatMoney(product.compareAtMinor, currency, locale)}
                  </s>
                </>
              ) : null}
            </span>

            {/* Always a line, so prices sit level across a row whether or not
                a piece has a minimum. */}
            <span className="block text-[.9375rem] text-ink-soft">
              {product.minOrderQty > 1
                ? `Minimum order ${product.minOrderQty}`
                : "No minimum order"}
            </span>
          </span>
        </span>
      </Link>
    </article>
  );
}

export function ProductGrid({
  products,
  currency,
  locale,
}: {
  products: Card[];
  currency: string;
  locale: string;
}) {
  /**
   * Decided for the grid, not per card: a line reserved on every piece is
   * consistent, and a line reserved on some is the unevenness itself. A shop
   * with no brands and no reviews has neither line on any card.
   */
  const showBrand = products.some((product) => product.brandName);
  const showRating = products.some((product) => product.ratingCount > 0);

  return (
    <ul className={SHEET_GRID}>
      {products.map((product, index) => (
        <li
          key={product.id}
          className="group/cell relative"
          style={{ "--spot": INKS[index % INKS.length] } as CSSProperties}
        >
          <CropMarks className="pointer-events-none absolute -inset-px text-paper/50 transition-colors group-focus-within/cell:text-(--spot) group-hover/cell:text-(--spot)" />
          <ProductCard
            product={product}
            currency={currency}
            locale={locale}
            showBrand={showBrand}
            showRating={showRating}
            // Only the first row is above the fold.
            priority={index < 4}
          />
        </li>
      ))}
    </ul>
  );
}
