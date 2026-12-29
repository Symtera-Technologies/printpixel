/**
 * How big the home-page banner is, and the classes each size turns into.
 *
 * Deliberately free of `server-only` and of any database import, for the same
 * reason lib/theme-css.ts is: the hero slider is a client component and the
 * /admin/home picker is a client component, while lib/home.ts -- which reads
 * the setting -- drags Prisma in behind it. One module both sides can import.
 */

export const HERO_SIZES = [
  "natural",
  "natural-full",
  "small",
  "medium",
  "large",
  "full",
] as const;

export type HeroSize = (typeof HERO_SIZES)[number];

export const HERO_SIZE_OPTIONS: {
  key: HeroSize;
  label: string;
  hint: string;
}[] = [
  {
    key: "natural",
    label: "Match the image",
    hint: "The banner takes the shape of the first slide's image, so nothing is cropped. Best when every slide is the same shape.",
  },
  {
    key: "natural-full",
    label: "Match the image, full width",
    hint: "The same, edge to edge. Pick this for a ready-made banner that already fills its width.",
  },
  {
    key: "small",
    label: "Small",
    hint: "A short strip. Products start above the fold on most screens.",
  },
  {
    key: "medium",
    label: "Medium",
    hint: "A wide banner inside the page column. The default.",
  },
  {
    key: "large",
    label: "Large",
    hint: "Taller, for one strong photograph.",
  },
  {
    key: "full",
    label: "Full width",
    hint: "Edge to edge, square corners. Ignores the page margins.",
  },
];

/**
 * The banner's frame.
 *
 * Every size pulls up by the main element's own top padding, so the banner
 * sits against the header instead of floating below it -- a banner with a gap
 * above it reads as a card that failed to load, not as a hero.
 *
 * "Full width" then escapes the centred column entirely with `.full-bleed`
 * (globals.css) and drops its rounding and side borders, because a rounded
 * corner at the edge of the screen is a seam.
 */
export function heroFrameClass(size: HeroSize): string {
  const base = "relative isolate -mt-10 overflow-hidden sm:-mt-14";

  return isFullWidth(size)
    ? `${base} full-bleed border-y border-border-subtle bg-surface`
    : `${base} rounded-3xl border border-border-subtle bg-surface`;
}

/** The two shapes that escape the centred column. */
function isFullWidth(size: HeroSize): boolean {
  return size === "full" || size === "natural-full";
}

/** The two shapes whose height comes from the artwork rather than a preset. */
export function isNaturalSize(size: HeroSize): boolean {
  return size === "natural" || size === "natural-full";
}

/**
 * The narrowest shape "Match the image" will honour, as width / height.
 *
 * A banner is wide, and the frame is as wide as the page: let a square or a
 * portrait image set the shape and the hero becomes two thousand pixels of
 * scrolling on a desktop monitor. Anything squarer than this is cover-cropped
 * to it, which is the one case where "Match the image" still crops -- hence
 * the "best with a wide banner" in the hint. Real banner artwork is 3:1 or
 * wider and never comes near the clamp.
 */
const MIN_NATURAL_RATIO = 2;

/**
 * The first slide's shape, as a CSS `aspect-ratio` value, or null when it
 * cannot be known -- no image, or a slide uploaded before the size was
 * recorded. A null sends the caller back to a preset.
 *
 * One ratio for the whole slider, taken from the first slide: the frame is a
 * single box that each slide fades through, and a box that resized per slide
 * would shunt the page up and down as the carousel advanced.
 */
export function heroNaturalRatio(
  image: { imageWidth: number | null; imageHeight: number | null } | undefined,
): string | null {
  const width = image?.imageWidth;
  const height = image?.imageHeight;

  if (!width || !height || width <= 0 || height <= 0) return null;

  return `${Math.max(width / height, MIN_NATURAL_RATIO)}`;
}

/**
 * The height, as a ratio of whatever width the frame ended up with.
 *
 * The `min-h` floor is for phones, where the ratio alone would leave a letter
 * slot too short to hold a headline; `sm:min-h-0` hands control back to the
 * ratio as soon as there is room. Full width is capped instead of floored:
 * 24/9 of a 2000px monitor is a banner nobody can see past.
 */
export function heroViewportClass(size: HeroSize): string {
  switch (size) {
    // No ratio class and no floor: the shape arrives as an inline
    // `aspect-ratio` from the image itself, and a min-height would fight it
    // and crop the very thing this mode exists to keep whole.
    case "natural":
    case "natural-full":
      return "relative w-full";
    case "small":
      return "relative aspect-21/6 min-h-72 w-full sm:min-h-0";
    case "large":
      return "relative aspect-16/9 min-h-112 w-full sm:min-h-0";
    case "full":
      return "relative aspect-24/9 max-h-[34rem] min-h-100 w-full sm:min-h-0";
    case "medium":
    default:
      return "relative aspect-21/9 min-h-100 w-full sm:min-h-0";
  }
}

/**
 * Where the headline sits inside the frame.
 *
 * At full width the copy is held to the same column as the rest of the page,
 * so the headline starts on the line the nav and the product grid start on
 * rather than against the glass.
 */
export function heroContentClass(size: HeroSize): string {
  const base = "relative flex h-full flex-col items-start justify-center gap-5";

  // `max-w-6xl px-4` is the header's own column, repeated so the headline
  // starts on exactly the line the nav and the product grid start on.
  return isFullWidth(size)
    ? `${base} mx-auto w-full max-w-6xl px-4 py-7 sm:py-12`
    : `${base} p-7 sm:p-12 lg:p-16`;
}
