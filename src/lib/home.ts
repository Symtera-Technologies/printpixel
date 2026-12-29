import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { prisma } from "./prisma";
import { TAGS } from "./cache-tags";
import { HERO_SIZES, type HeroSize } from "./hero-size";
import { isInternalHref } from "./validation";

/**
 * Home-page composition: which sections appear, the hero slides, and the copy
 * for the split image/text block. All of it is editable at /admin/home.
 *
 * These live in the same key/value Setting table as store settings but in their
 * own module, because they are a different concern with a different editor
 * screen -- folding a dozen `home.*` keys into StoreSettings would make every
 * consumer of that type carry them.
 *
 * Toggles are stored as JSON booleans so an admin can turn a section off
 * without deleting its content: flipping it back on restores the copy.
 */

export type HomeSection =
  | "hero"
  | "categories"
  | "featured"
  | "promo"
  | "offers"
  | "testimonials";

export type PromoBlock = {
  title: string;
  body: string;
  ctaLabel: string;
  ctaHref: string;
  imagePath: string;
  imageAlt: string;
  /** Which side the image sits on at desktop widths. */
  imageSide: "left" | "right";
};

export type HomeConfig = {
  sections: Record<HomeSection, boolean>;
  /** How big the banner is; see HERO_SIZE_OPTIONS in lib/hero-size.ts. */
  heroSize: HeroSize;
  promo: PromoBlock;
  featuredTitle: string;
  offersTitle: string;
  testimonialsTitle: string;
};

export const HOME_SECTIONS: { key: HomeSection; label: string; hint: string }[] =
  [
    { key: "hero", label: "Hero slider", hint: "Full-width banner slides." },
    {
      key: "categories",
      label: "Category icons",
      hint: "A row of category icons under the hero.",
    },
    {
      key: "featured",
      label: "Featured products",
      hint: "Products marked featured in the product editor.",
    },
    {
      key: "promo",
      label: "Split image / text block",
      hint: "One image beside a headline, paragraph and button.",
    },
    {
      key: "offers",
      label: "Latest offers & discounts",
      hint: "Products whose compare-at price is above their price.",
    },
    {
      key: "testimonials",
      label: "Testimonials",
      hint: "Approved product reviews, scrolling automatically.",
    },
  ];

export const HOME_KEYS = {
  hero: "home.hero.enabled",
  heroSize: "home.hero.size",
  categories: "home.categories.enabled",
  featured: "home.featured.enabled",
  promo: "home.promo.enabled",
  offers: "home.offers.enabled",
  testimonials: "home.testimonials.enabled",
  promoTitle: "home.promo.title",
  promoBody: "home.promo.body",
  promoCtaLabel: "home.promo.ctaLabel",
  promoCtaHref: "home.promo.ctaHref",
  promoImagePath: "home.promo.imagePath",
  promoImageAlt: "home.promo.imageAlt",
  promoImageSide: "home.promo.imageSide",
  featuredTitle: "home.featured.title",
  offersTitle: "home.offers.title",
  testimonialsTitle: "home.testimonials.title",
} as const;

export const HOME_DEFAULTS: HomeConfig = {
  sections: {
    hero: true,
    categories: true,
    featured: true,
    promo: true,
    offers: true,
    testimonials: true,
  },
  heroSize: "medium",
  promo: {
    title: "Built to be worn, not stored",
    body: "Every piece is chosen for how it holds up after the fiftieth wash, not the first. Fewer things, made properly.",
    ctaLabel: "Shop the collection",
    ctaHref: "/products",
    imagePath: "",
    imageAlt: "",
    imageSide: "left",
  },
  featuredTitle: "Featured",
  offersTitle: "Latest offers & discounts",
  testimonialsTitle: "What customers say",
};

function readString(
  rows: Map<string, string>,
  key: string,
  fallback: string,
): string {
  const raw = rows.get(key);
  if (raw === undefined) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === "string" ? parsed : fallback;
  } catch {
    // A hand-edited row that is not valid JSON: treat it as a plain string.
    return raw;
  }
}

function readBoolean(
  rows: Map<string, string>,
  key: string,
  fallback: boolean,
): boolean {
  const raw = rows.get(key);
  if (raw === undefined) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === "boolean" ? parsed : fallback;
  } catch {
    return raw === "true";
  }
}

export async function getHomeConfig(): Promise<HomeConfig> {
  "use cache";
  cacheTag(TAGS.home, TAGS.settings);
  cacheLife("hours");

  const rows = new Map(
    (
      await prisma.setting.findMany({
        where: { key: { startsWith: "home." } },
        select: { key: true, value: true },
      })
    ).map((row) => [row.key, row.value]),
  );

  const side = readString(
    rows,
    HOME_KEYS.promoImageSide,
    HOME_DEFAULTS.promo.imageSide,
  );

  // A stored size that is no longer one of the options -- a hand-edited row,
  // or one left behind by a rename -- falls back rather than reaching the
  // storefront as a class name that does not exist.
  const size = readString(rows, HOME_KEYS.heroSize, HOME_DEFAULTS.heroSize);
  const heroSize = (HERO_SIZES as readonly string[]).includes(size)
    ? (size as HeroSize)
    : HOME_DEFAULTS.heroSize;

  // Same reasoning as heroSize, applied to the one stored value that becomes
  // an href: a row written before the href check was tightened, or edited by
  // hand, falls back rather than reaching the storefront as a link off this
  // site. Write-time validation is not the last word on a value that is
  // rendered as a destination on every request.
  const storedPromoCtaHref = readString(
    rows,
    HOME_KEYS.promoCtaHref,
    HOME_DEFAULTS.promo.ctaHref,
  );
  const promoCtaHref = isInternalHref(storedPromoCtaHref)
    ? storedPromoCtaHref
    : HOME_DEFAULTS.promo.ctaHref;

  return {
    sections: {
      hero: readBoolean(rows, HOME_KEYS.hero, HOME_DEFAULTS.sections.hero),
      categories: readBoolean(
        rows,
        HOME_KEYS.categories,
        HOME_DEFAULTS.sections.categories,
      ),
      featured: readBoolean(
        rows,
        HOME_KEYS.featured,
        HOME_DEFAULTS.sections.featured,
      ),
      promo: readBoolean(rows, HOME_KEYS.promo, HOME_DEFAULTS.sections.promo),
      offers: readBoolean(rows, HOME_KEYS.offers, HOME_DEFAULTS.sections.offers),
      testimonials: readBoolean(
        rows,
        HOME_KEYS.testimonials,
        HOME_DEFAULTS.sections.testimonials,
      ),
    },
    heroSize,
    promo: {
      title: readString(rows, HOME_KEYS.promoTitle, HOME_DEFAULTS.promo.title),
      body: readString(rows, HOME_KEYS.promoBody, HOME_DEFAULTS.promo.body),
      ctaLabel: readString(
        rows,
        HOME_KEYS.promoCtaLabel,
        HOME_DEFAULTS.promo.ctaLabel,
      ),
      ctaHref: promoCtaHref,
      imagePath: readString(rows, HOME_KEYS.promoImagePath, ""),
      imageAlt: readString(rows, HOME_KEYS.promoImageAlt, ""),
      imageSide: side === "right" ? "right" : "left",
    },
    featuredTitle: readString(
      rows,
      HOME_KEYS.featuredTitle,
      HOME_DEFAULTS.featuredTitle,
    ),
    offersTitle: readString(
      rows,
      HOME_KEYS.offersTitle,
      HOME_DEFAULTS.offersTitle,
    ),
    testimonialsTitle: readString(
      rows,
      HOME_KEYS.testimonialsTitle,
      HOME_DEFAULTS.testimonialsTitle,
    ),
  };
}

export type HeroSlide = {
  id: string;
  headline: string;
  subheadline: string | null;
  ctaLabel: string | null;
  ctaHref: string | null;
  imagePath: string | null;
  imageAlt: string | null;
  imageWidth: number | null;
  imageHeight: number | null;
  showText: boolean;
};

export async function getHeroSlides(): Promise<HeroSlide[]> {
  "use cache";
  cacheTag(TAGS.home);
  cacheLife("hours");

  const slides = await prisma.heroSlide.findMany({
    where: { isActive: true },
    select: {
      id: true,
      headline: true,
      subheadline: true,
      ctaLabel: true,
      ctaHref: true,
      imagePath: true,
      imageAlt: true,
      imageWidth: true,
      imageHeight: true,
      showText: true,
    },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  });

  // A slide whose stored href is not an internal path loses its button rather
  // than carrying visitors off the site; the slider already renders nothing
  // when ctaHref is null.
  return slides.map((slide) => ({
    ...slide,
    ctaHref:
      slide.ctaHref !== null && isInternalHref(slide.ctaHref)
        ? slide.ctaHref
        : null,
  }));
}
