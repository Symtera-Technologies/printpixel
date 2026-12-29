/**
 * The five categories, in the order they are offered everywhere: the header,
 * the mobile menu, the footer and the home page's tiles.
 *
 * Fixed rather than read from the database on purpose. Each one has its own
 * ink, its own short label for a header with room for six words, and (on the
 * home page) its own 3D model -- none of which a category row carries. The
 * slugs are the ones the catalogue is seeded with.
 */
export const CATEGORIES = [
  {
    slug: "packaging-food",
    label: "Packaging",
    name: "Packaging & Food Printing",
    tint: "var(--y)",
  },
  {
    slug: "marketing-business",
    label: "Business printing",
    name: "Marketing & Business Printing",
    tint: "var(--c)",
  },
  {
    slug: "labels-stickers-signs",
    label: "Stickers & signs",
    name: "Labels, Stickers & Signs",
    tint: "var(--m)",
  },
  {
    slug: "apparel",
    label: "Apparel",
    name: "Apparel & Wearables",
    tint: "var(--paper)",
  },
  {
    slug: "promotional-gifts",
    label: "Gifts",
    name: "Promotional Products & Gifts",
    tint: "var(--c)",
  },
] as const;

/** Where every "Request a quote" goes: a CMS page, until there is a form. */
export const QUOTE_HREF = "/p/custom-quote";

/** A custom property on an element, without arguing with React's CSS types. */
export function vars(values: Record<`--${string}`, string | number>) {
  return values as React.CSSProperties;
}
