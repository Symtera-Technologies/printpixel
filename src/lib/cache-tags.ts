/**
 * Every cached read tags itself here, and every mutation invalidates the same
 * tags. Keeping both sides in one file is what stops the catalogue going stale
 * after an admin edit.
 *
 * Tags are stored in plain text by the cache, so they only ever contain ids and
 * slugs -- never an email, token or anything else sensitive.
 */
export const TAGS = {
  products: "products",
  product: (slug: string) => `product:${slug}`,
  categories: "categories",
  category: (slug: string) => `category:${slug}`,
  brands: "brands",
  brand: (slug: string) => `brand:${slug}`,
  pages: "pages",
  page: (slug: string) => `page:${slug}`,
  settings: "settings",
  /**
   * The storefront's colours, corners and heading face. Its own tag rather
   * than part of "settings": the shell on every route reads it, and changing
   * a colour should not have to throw the catalogue away.
   */
  theme: "theme",
  /** Hero slides, section toggles and the promo block: all of /admin/home. */
  home: "home",
  /** Approved reviews, which feed both the PDP and the home testimonials. */
  reviews: "reviews",
  /**
   * The import batch list and any one batch's progress. Its own tag because a
   * running import rewrites it every few seconds, and the catalogue must not
   * be thrown away at that rate.
   */
  imports: "imports",
} as const;
