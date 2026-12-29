import { CropMarks, SHEET_GRID } from "./product-card";

/**
 * Suspense fallbacks. These are what the prerendered shell actually contains
 * for any part of the page that depends on the URL, so they are the same sheet
 * as the real grid -- same columns, same gutters, same crop marks -- with a
 * blank where each piece will land. A fallback that is merely card-shaped
 * moves the page when it is replaced, which is the jump it was meant to
 * prevent.
 */

export function ProductGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <ul aria-busy="true" aria-label="Loading products" className={SHEET_GRID}>
      {Array.from({ length: count }, (_, index) => (
        <li key={index} className="relative">
          <CropMarks className="pointer-events-none absolute -inset-px text-paper/50" />
          <div className="aspect-square bg-surface motion-safe:animate-pulse" />
          {/* Two lines of name, the price and the minimum. */}
          <div className="pt-4">
            <div className="h-[2.1em] text-[clamp(1.25rem,1.9vw,1.625rem)]">
              <div className="h-[.8em] w-2/3 bg-surface motion-safe:animate-pulse" />
            </div>
            <div className="mt-3 h-4 w-1/2 bg-surface motion-safe:animate-pulse" />
            <div className="mt-2 h-4 w-2/5 bg-surface motion-safe:animate-pulse" />
          </div>
        </li>
      ))}
    </ul>
  );
}
