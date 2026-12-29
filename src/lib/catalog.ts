import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./prisma";
import { TAGS } from "./cache-tags";
import type { PriceBreak } from "./price-breaks";
import { averageRating } from "./rating";

/**
 * The storefront's read layer. Every function here is a Cache Function:
 * `'use cache'` plus a `cacheTag` that the admin mutations already invalidate
 * (see cache-tags.ts), so an edit in /admin shows up immediately instead of
 * waiting for a cacheLife window to lapse.
 *
 * Two constraints shape the shapes below:
 *
 * 1. Arguments and return values of a Cache Function must be serializable, so
 *    nothing here returns a Prisma model directly -- `Date`s become ISO strings
 *    and money stays an integer number of minor units.
 * 2. A Cache Function may not read `cookies()` or `headers()`. Nothing in the
 *    catalogue is per-visitor, so that costs us nothing; the cart (which is)
 *    reads uncached.
 *
 * `cacheLife("minutes")` on the product reads is a backstop, not the mechanism:
 * tags do the real invalidation. It only bounds staleness if a tag is ever
 * missed -- which matters most for `totalStock`, where being wrong means
 * offering something we cannot ship.
 */

const PUBLISHED = {
  status: "PUBLISHED",
} satisfies Prisma.ProductWhereInput;

export type ProductCard = {
  id: string;
  slug: string;
  name: string;
  shortDesc: string | null;
  imagePath: string | null;
  imageAlt: string | null;
  minPriceMinor: number;
  maxPriceMinor: number;
  compareAtMinor: number | null;
  totalStock: number;
  /** False when the product is made to order: it never shows as sold out. */
  trackInventory: boolean;
  ratingAverage: number | null;
  ratingCount: number;
  categoryName: string | null;
  categorySlug: string | null;
  brandName: string | null;
  brandSlug: string | null;
  /** Key of MOCKUPS in lib/mockups.ts, or null for a product that takes no artwork. */
  mockup: string | null;
  /** The fewest units one cart line may carry; 1 means no minimum. */
  minOrderQty: number;
};

export type CategorySummary = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  imagePath: string | null;
  productCount: number;
};

export type ProductSort = "newest" | "price-asc" | "price-desc" | "name";

export const PRODUCT_SORTS: { value: ProductSort; label: string }[] = [
  { value: "newest", label: "Newest" },
  { value: "price-asc", label: "Price: low to high" },
  { value: "price-desc", label: "Price: high to low" },
  { value: "name", label: "Name: A to Z" },
];

export type ProductQuery = {
  q?: string;
  category?: string;
  brand?: string;
  sort?: ProductSort;
  inStock?: boolean;
  page?: number;
  pageSize?: number;
};

export type ProductPage = {
  items: ProductCard[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
};

/**
 * A product's categories, main one first.
 *
 * Ordered by the membership's own position rather than by the category's,
 * because which category is a product's MAIN one is a fact about the product:
 * "Packaging" may be first for a food bag and second for a tote. Position 0 is
 * the main one, and the places that can only show one -- breadcrumb, related
 * row, JSON-LD, the admin list -- all read it through mainCategory() so they
 * cannot drift apart and start naming different categories for one product.
 */
const CATEGORY_MEMBERSHIPS = {
  select: { category: { select: { name: true, slug: true } } },
  orderBy: { position: "asc" },
} as const;

function mainCategory<T>(memberships: { category: T }[]): T | null {
  return memberships[0]?.category ?? null;
}

const CARD_SELECT = {
  id: true,
  slug: true,
  name: true,
  shortDesc: true,
  minPriceMinor: true,
  maxPriceMinor: true,
  totalStock: true,
  trackInventory: true,
  ratingSum: true,
  ratingCount: true,
  mockup: true,
  minOrderQty: true,
  categories: CATEGORY_MEMBERSHIPS,
  brand: { select: { name: true, slug: true, isActive: true } },
  images: {
    select: { path: true, alt: true },
    orderBy: { position: "asc" },
    take: 1,
  },
  // The cheapest active variant is the one whose price the card shows, so its
  // compare-at is the only one that may legitimately be struck through.
  variants: {
    where: { isActive: true },
    select: { compareAtMinor: true },
    orderBy: { priceMinor: "asc" },
    take: 1,
  },
} satisfies Prisma.ProductSelect;

/**
 * Derived from the select rather than written out again, so adding a field to
 * CARD_SELECT cannot drift from the type that consumes it.
 */
type CardRow = Prisma.ProductGetPayload<{ select: typeof CARD_SELECT }>;

function toCard(row: CardRow): ProductCard {
  const compareAt = row.variants[0]?.compareAtMinor ?? null;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    shortDesc: row.shortDesc,
    imagePath: row.images[0]?.path ?? null,
    imageAlt: row.images[0]?.alt ?? null,
    minPriceMinor: row.minPriceMinor,
    maxPriceMinor: row.maxPriceMinor,
    // Only a genuine discount is worth rendering.
    compareAtMinor:
      compareAt !== null && compareAt > row.minPriceMinor ? compareAt : null,
    totalStock: row.totalStock,
    trackInventory: row.trackInventory,
    ratingAverage: averageRating(row.ratingSum, row.ratingCount),
    ratingCount: row.ratingCount,
    categoryName: mainCategory(row.categories)?.name ?? null,
    categorySlug: mainCategory(row.categories)?.slug ?? null,
    // A hidden brand is treated as no brand on the storefront. The product
    // stays on sale -- taking it down with the brand would be a surprising
    // amount of collateral for a checkbox -- but it stops naming and linking
    // to a page that now 404s.
    brandName: row.brand?.isActive ? row.brand.name : null,
    brandSlug: row.brand?.isActive ? row.brand.slug : null,
    mockup: row.mockup,
    minOrderQty: row.minOrderQty,
  };
}

const ORDER_BY = {
  newest: [{ publishedAt: "desc" }, { createdAt: "desc" }],
  "price-asc": [{ minPriceMinor: "asc" }, { name: "asc" }],
  "price-desc": [{ minPriceMinor: "desc" }, { name: "asc" }],
  name: [{ name: "asc" }],
} satisfies Record<ProductSort, Prisma.ProductOrderByWithRelationInput[]>;

export async function listProducts(query: ProductQuery): Promise<ProductPage> {
  "use cache";
  cacheTag(TAGS.products, TAGS.categories, TAGS.brands);
  cacheLife("minutes");

  const pageSize = Math.min(Math.max(query.pageSize ?? 12, 1), 48);
  const sort = query.sort ?? "newest";
  const q = query.q?.trim();

  const where = {
    ...PUBLISHED,
    ...(q ? { name: { contains: q } } : {}),
    ...(query.category
      ? { categories: { some: { category: { slug: query.category } } } }
      : {}),
    // A hidden brand filters to nothing rather than to everything: `isActive`
    // here is what stops /brand/[slug] listing a shop's whole catalogue the
    // moment somebody unticks the brand.
    ...(query.brand ? { brand: { slug: query.brand, isActive: true } } : {}),
    // "In stock" must not hide a made-to-order product, which has no stock to
    // have any of.
    ...(query.inStock
      ? { OR: [{ trackInventory: false }, { totalStock: { gt: 0 } }] }
      : {}),
  };

  // Count first: a deep ?page= should land on the last real page rather than
  // render an empty grid.
  const total = await prisma.product.count({ where });
  const pageCount = Math.max(Math.ceil(total / pageSize), 1);
  const page = Math.min(Math.max(query.page ?? 1, 1), pageCount);

  const rows = await prisma.product.findMany({
    where,
    select: CARD_SELECT,
    orderBy: ORDER_BY[sort],
    skip: (page - 1) * pageSize,
    take: pageSize,
  });

  return { items: rows.map(toCard), total, page, pageSize, pageCount };
}

export async function getFeaturedProducts(limit = 8): Promise<ProductCard[]> {
  "use cache";
  cacheTag(TAGS.products);
  cacheLife("minutes");

  const rows = await prisma.product.findMany({
    where: { ...PUBLISHED, isFeatured: true },
    select: CARD_SELECT,
    orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
    take: limit,
  });

  return rows.map(toCard);
}

export async function getCategories(): Promise<CategorySummary[]> {
  "use cache";
  cacheTag(TAGS.categories, TAGS.products);
  cacheLife("hours");

  const rows = await prisma.category.findMany({
    where: { isActive: true },
    select: {
      id: true,
      slug: true,
      name: true,
      description: true,
      imagePath: true,
      // Counting memberships now, so the filter reaches through to the
      // product on the other side of the join.
      _count: { select: { products: { where: { product: PUBLISHED } } } },
    },
    orderBy: [{ position: "asc" }, { name: "asc" }],
  });

  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    imagePath: row.imagePath,
    productCount: row._count.products,
  }));
}

export async function getCategoryBySlug(
  slug: string,
): Promise<CategorySummary | null> {
  "use cache";
  cacheTag(TAGS.category(slug), TAGS.products);
  cacheLife("hours");

  const row = await prisma.category.findFirst({
    where: { slug, isActive: true },
    select: {
      id: true,
      slug: true,
      name: true,
      description: true,
      imagePath: true,
      // Counting memberships now, so the filter reaches through to the
      // product on the other side of the join.
      _count: { select: { products: { where: { product: PUBLISHED } } } },
    },
  });

  if (!row) return null;

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    imagePath: row.imagePath,
    productCount: row._count.products,
  };
}

// --- brands ---------------------------------------------------------------

export type BrandSummary = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  logoPath: string | null;
  website: string | null;
  productCount: number;
};

const BRAND_SELECT = {
  id: true,
  slug: true,
  name: true,
  description: true,
  logoPath: true,
  website: true,
  _count: { select: { products: { where: PUBLISHED } } },
} satisfies Prisma.BrandSelect;

type BrandRow = Prisma.BrandGetPayload<{ select: typeof BRAND_SELECT }>;

function toBrand(row: BrandRow): BrandSummary {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    logoPath: row.logoPath,
    website: row.website,
    productCount: row._count.products,
  };
}

/**
 * Every visible brand, for the catalogue filter and the brand index.
 *
 * Tagged on products as well as brands because the count moves when a product
 * is published, not only when a brand is edited.
 */
export async function getBrands(): Promise<BrandSummary[]> {
  "use cache";
  cacheTag(TAGS.brands, TAGS.products);
  cacheLife("hours");

  const rows = await prisma.brand.findMany({
    where: { isActive: true },
    select: BRAND_SELECT,
    orderBy: [{ position: "asc" }, { name: "asc" }],
  });

  return rows.map(toBrand);
}

/**
 * The brands that have something to sell, for a filter dropdown.
 *
 * A brand with no published products is a real row an admin is working on,
 * but offering it as a filter leads to an empty grid, so the storefront's
 * controls use this and the brand index uses getBrands().
 */
export async function getBrandsWithProducts(): Promise<BrandSummary[]> {
  const brands = await getBrands();
  return brands.filter((brand) => brand.productCount > 0);
}

export async function getBrandBySlug(
  slug: string,
): Promise<BrandSummary | null> {
  "use cache";
  cacheTag(TAGS.brand(slug), TAGS.products);
  cacheLife("hours");

  const row = await prisma.brand.findFirst({
    where: { slug, isActive: true },
    select: BRAND_SELECT,
  });

  return row ? toBrand(row) : null;
}

// --- product detail -------------------------------------------------------

export type VariantDetail = {
  id: string;
  sku: string;
  label: string;
  priceMinor: number;
  compareAtMinor: number | null;
  stock: number;
  isLowStock: boolean;
  /** optionId -> optionValueId, so the picker can match a selection. */
  selection: Record<string, string>;
};

export type ProductDetail = {
  id: string;
  slug: string;
  name: string;
  shortDesc: string | null;
  description: string | null;
  /** Title colour as #rrggbb, or null for the theme accent. */
  headlineColor: string | null;
  seoTitle: string | null;
  seoDesc: string | null;
  publishedAt: string | null;
  minPriceMinor: number;
  maxPriceMinor: number;
  totalStock: number;
  /** False when the product is made to order: stock is not a ceiling. */
  trackInventory: boolean;
  /** Units of this product one order may hold; 0 means "no product rule". */
  maxPerOrder: number;
  /** The fewest units one cart line may carry; 1 means no minimum. */
  minOrderQty: number;
  /** Quantity breaks, smallest quantity first. See lib/price-breaks.ts. */
  priceBreaks: PriceBreak[];
  /** Key of MOCKUPS in lib/mockups.ts, or null for a product that takes no artwork. */
  mockup: string | null;
  /** Where artwork can go, in display order. `side` is a side key of the mockup. */
  printAreas: {
    id: string;
    side: string;
    name: string;
    x: number;
    y: number;
    w: number;
    h: number;
  }[];
  ratingAverage: number | null;
  ratingCount: number;
  /** The main category -- position 0 -- for the breadcrumb and the JSON-LD. */
  categoryName: string | null;
  categorySlug: string | null;
  /** Every category it sits in, main one first. */
  categories: { name: string; slug: string }[];
  brandName: string | null;
  brandSlug: string | null;
  images: { id: string; path: string; alt: string | null }[];
  options: {
    id: string;
    name: string;
    values: { id: string; value: string }[];
  }[];
  variants: VariantDetail[];
};

export async function getProductBySlug(
  slug: string,
): Promise<ProductDetail | null> {
  "use cache";
  cacheTag(TAGS.product(slug), TAGS.products);
  cacheLife("minutes");

  const row = await prisma.product.findFirst({
    // Drafts and archived products must 404 on the storefront even though the
    // slug exists -- the admin preview path is /admin, not a secret query flag.
    where: { slug, ...PUBLISHED },
    select: {
      id: true,
      slug: true,
      name: true,
      shortDesc: true,
      description: true,
      headlineColor: true,
      seoTitle: true,
      seoDesc: true,
      publishedAt: true,
      minPriceMinor: true,
      maxPriceMinor: true,
      totalStock: true,
      trackInventory: true,
      maxPerOrder: true,
      minOrderQty: true,
      priceBreaks: {
        select: { minQty: true, percentOff: true },
        orderBy: { minQty: "asc" },
      },
      mockup: true,
      printAreas: {
        select: { id: true, side: true, name: true, x: true, y: true, w: true, h: true },
        orderBy: { position: "asc" },
      },
      ratingSum: true,
      ratingCount: true,
      categories: CATEGORY_MEMBERSHIPS,
      brand: { select: { name: true, slug: true, isActive: true } },
      images: {
        select: { id: true, path: true, alt: true },
        orderBy: { position: "asc" },
      },
      options: {
        select: {
          id: true,
          name: true,
          values: {
            select: { id: true, value: true },
            orderBy: { position: "asc" },
          },
        },
        orderBy: { position: "asc" },
      },
      variants: {
        where: { isActive: true },
        select: {
          id: true,
          sku: true,
          label: true,
          priceMinor: true,
          compareAtMinor: true,
          stock: true,
          lowStockAt: true,
          optionValues: {
            select: { optionValue: { select: { id: true, optionId: true } } },
          },
        },
        orderBy: { position: "asc" },
      },
    },
  });

  if (!row) return null;

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    shortDesc: row.shortDesc,
    description: row.description,
    headlineColor: row.headlineColor,
    seoTitle: row.seoTitle,
    seoDesc: row.seoDesc,
    // A Date would not survive the cache boundary.
    publishedAt: row.publishedAt?.toISOString() ?? null,
    minPriceMinor: row.minPriceMinor,
    maxPriceMinor: row.maxPriceMinor,
    totalStock: row.totalStock,
    trackInventory: row.trackInventory,
    maxPerOrder: row.maxPerOrder,
    minOrderQty: row.minOrderQty,
    priceBreaks: row.priceBreaks,
    mockup: row.mockup,
    printAreas: row.printAreas,
    ratingAverage: averageRating(row.ratingSum, row.ratingCount),
    ratingCount: row.ratingCount,
    categoryName: mainCategory(row.categories)?.name ?? null,
    categorySlug: mainCategory(row.categories)?.slug ?? null,
    categories: row.categories.map((row) => row.category),
    brandName: row.brand?.isActive ? row.brand.name : null,
    brandSlug: row.brand?.isActive ? row.brand.slug : null,
    images: row.images,
    options: row.options,
    variants: row.variants.map((variant) => ({
      id: variant.id,
      sku: variant.sku,
      label: variant.label,
      priceMinor: variant.priceMinor,
      compareAtMinor:
        variant.compareAtMinor !== null &&
        variant.compareAtMinor > variant.priceMinor
          ? variant.compareAtMinor
          : null,
      stock: variant.stock,
      isLowStock: variant.stock > 0 && variant.stock <= variant.lowStockAt,
      selection: Object.fromEntries(
        variant.optionValues.map(({ optionValue }) => [
          optionValue.optionId,
          optionValue.id,
        ]),
      ),
    })),
  };
}

export async function getRelatedProducts(
  categorySlug: string | null,
  excludeId: string,
  limit = 4,
): Promise<ProductCard[]> {
  "use cache";
  cacheTag(TAGS.products);
  cacheLife("minutes");

  const rows = await prisma.product.findMany({
    where: {
      ...PUBLISHED,
      id: { not: excludeId },
      ...(categorySlug
        ? { categories: { some: { category: { slug: categorySlug } } } }
        : {}),
    },
    select: CARD_SELECT,
    orderBy: [{ totalStock: "desc" }, { publishedAt: "desc" }],
    take: limit,
  });

  return rows.map(toCard);
}

// --- CMS pages ------------------------------------------------------------

export type CmsPage = {
  slug: string;
  title: string;
  body: string;
  seoTitle: string | null;
  seoDesc: string | null;
  updatedAt: string;
};

export async function getCmsPage(slug: string): Promise<CmsPage | null> {
  "use cache";
  cacheTag(TAGS.page(slug), TAGS.pages);
  cacheLife("hours");

  const row = await prisma.page.findFirst({
    where: { slug, isPublished: true },
    select: {
      slug: true,
      title: true,
      body: true,
      seoTitle: true,
      seoDesc: true,
      updatedAt: true,
    },
  });

  if (!row) return null;
  return { ...row, updatedAt: row.updatedAt.toISOString() };
}

// --- build-time slug lists ------------------------------------------------

/**
 * These feed generateStaticParams, so they run in the build-time generator
 * context where there is no request. They are deliberately NOT Cache
 * Functions: a build is a single pass, caching a one-shot query buys nothing,
 * and `'use cache'` inside a build-time generator is the wrong place for it.
 *
 * Anything not in these lists still renders on demand (dynamicParams defaults
 * to true), so a product added after the build works immediately.
 */
export async function listProductSlugs(): Promise<string[]> {
  const rows = await prisma.product.findMany({
    where: PUBLISHED,
    select: { slug: true },
  });
  return rows.map((row) => row.slug);
}

export type DigestProduct = {
  slug: string;
  name: string;
  shortDesc: string | null;
  minPriceMinor: number;
  maxPriceMinor: number;
  inStock: boolean;
  /** Printed to order: there is no stock to be in or out of. */
  madeToOrder: boolean;
  /** The fewest units one order line may carry; 1 means no minimum. */
  minOrderQty: number;
  categoryName: string | null;
  brandName: string | null;
};

/**
 * The whole catalogue in one flat, cheap list: what /llms.txt is written from.
 *
 * Deliberately not paginated. A language model asked "does this shop sell X"
 * reads one file or it reads nothing, and the answer has to be the catalogue
 * rather than the first twelve things on it.
 */
export async function listCatalogueDigest(
  limit = 500,
): Promise<DigestProduct[]> {
  "use cache";
  cacheTag(TAGS.products, TAGS.categories);
  cacheLife("hours");

  const rows = await prisma.product.findMany({
    where: PUBLISHED,
    select: {
      slug: true,
      name: true,
      shortDesc: true,
      minPriceMinor: true,
      maxPriceMinor: true,
      totalStock: true,
      trackInventory: true,
      minOrderQty: true,
      categories: CATEGORY_MEMBERSHIPS,
      brand: { select: { name: true, isActive: true } },
    },
    // Prisma cannot order by a to-many relation, and a product no longer has
    // one category to sort on anyway. Ordered by name in SQL so the slice
    // `take` keeps is stable, then grouped by main category below.
    orderBy: { name: "asc" },
    take: limit,
  });

  const digest = rows.map((row) => ({
    slug: row.slug,
    name: row.name,
    shortDesc: row.shortDesc,
    minPriceMinor: row.minPriceMinor,
    maxPriceMinor: row.maxPriceMinor,
    inStock: !row.trackInventory || row.totalStock > 0,
    madeToOrder: !row.trackInventory,
    minOrderQty: row.minOrderQty,
    categoryName: mainCategory(row.categories)?.name ?? null,
    brandName: row.brand?.isActive ? row.brand.name : null,
  }));

  // The grouping the old SQL ORDER BY gave: a reader of /llms.txt gets the
  // catalogue by category rather than one long alphabetical run. Uncategorised
  // last, where it reads as a remainder instead of a heading.
  return digest.sort(
    (a, b) =>
      (a.categoryName ?? "￿").localeCompare(b.categoryName ?? "￿") ||
      a.name.localeCompare(b.name),
  );
}

export type SitemapEntry = {
  slug: string;
  /** ISO, for <lastmod>. */
  updatedAt: string;
  /** The first image, for the sitemap's image extension. Null if none. */
  image: string | null;
};

/**
 * The sitemap's view of the catalogue: what to list, when it last changed and
 * what it looks like.
 *
 * `lastModified` is the product's own updatedAt rather than the time the
 * sitemap was generated. A file that claims every URL changed this morning
 * teaches a crawler to ignore the field; one that says which three products
 * actually changed gets those three recrawled.
 */
export async function listSitemapProducts(): Promise<SitemapEntry[]> {
  const rows = await prisma.product.findMany({
    where: PUBLISHED,
    select: {
      slug: true,
      updatedAt: true,
      images: { select: { path: true }, orderBy: { position: "asc" }, take: 1 },
    },
  });

  return rows.map((row) => ({
    slug: row.slug,
    updatedAt: row.updatedAt.toISOString(),
    image: row.images[0]?.path ?? null,
  }));
}

export async function listSitemapCategories(): Promise<SitemapEntry[]> {
  const rows = await prisma.category.findMany({
    where: { isActive: true },
    select: { slug: true, updatedAt: true },
  });
  return rows.map((row) => ({
    slug: row.slug,
    updatedAt: row.updatedAt.toISOString(),
    image: null,
  }));
}

/**
 * Brands with something to list. A brand page whose products are all drafts
 * is an empty grid, and an empty grid in a sitemap is a thin page a crawler
 * is right to hold against the rest of the site.
 */
export async function listSitemapBrands(): Promise<SitemapEntry[]> {
  const rows = await prisma.brand.findMany({
    where: { isActive: true, products: { some: PUBLISHED } },
    select: { slug: true, updatedAt: true, logoPath: true },
  });
  return rows.map((row) => ({
    slug: row.slug,
    updatedAt: row.updatedAt.toISOString(),
    image: row.logoPath,
  }));
}

export async function listSitemapPages(): Promise<SitemapEntry[]> {
  const rows = await prisma.page.findMany({
    where: { isPublished: true },
    select: { slug: true, updatedAt: true },
  });
  return rows.map((row) => ({
    slug: row.slug,
    updatedAt: row.updatedAt.toISOString(),
    image: null,
  }));
}

export async function listCategorySlugs(): Promise<string[]> {
  const rows = await prisma.category.findMany({
    where: { isActive: true },
    select: { slug: true },
  });
  return rows.map((row) => row.slug);
}

export async function listBrandSlugs(): Promise<string[]> {
  const rows = await prisma.brand.findMany({
    where: { isActive: true },
    select: { slug: true },
  });
  return rows.map((row) => row.slug);
}

export async function listCmsPageSlugs(): Promise<string[]> {
  const rows = await prisma.page.findMany({
    where: { isPublished: true },
    select: { slug: true },
  });
  return rows.map((row) => row.slug);
}

export async function getCmsPageLinks(): Promise<
  { slug: string; title: string }[]
> {
  "use cache";
  cacheTag(TAGS.pages);
  cacheLife("hours");

  return prisma.page.findMany({
    where: { isPublished: true },
    select: { slug: true, title: true },
    orderBy: { title: "asc" },
  });
}

// --- offers ---------------------------------------------------------------

/**
 * Products on offer: at least one active variant whose compare-at price is
 * above its selling price. The comparison is between two columns of the same
 * row, which needs a Prisma field reference rather than a literal -- a plain
 * `{ gt: ... }` can only compare against a value.
 *
 * Sold-out products are excluded here: an advertised discount that cannot be
 * bought is worse than no discount.
 */
export async function getDiscountedProducts(limit = 8): Promise<ProductCard[]> {
  "use cache";
  cacheTag(TAGS.products);
  cacheLife("minutes");

  const rows = await prisma.product.findMany({
    where: {
      ...PUBLISHED,
      OR: [{ trackInventory: false }, { totalStock: { gt: 0 } }],
      variants: {
        some: {
          isActive: true,
          compareAtMinor: { gt: prisma.productVariant.fields.priceMinor },
        },
      },
    },
    select: CARD_SELECT,
    orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
    take: limit,
  });

  return rows.map(toCard);
}

// --- reviews --------------------------------------------------------------

export type Testimonial = {
  id: string;
  authorName: string;
  rating: number;
  title: string | null;
  body: string;
  createdAt: string;
  productName: string;
  productSlug: string;
};

/**
 * Approved reviews, newest first, for the home-page testimonial marquee. Only
 * reviews of published products: quoting praise for a draft would link the
 * reader to a not-found page.
 */
export async function getTestimonials(limit = 12): Promise<Testimonial[]> {
  "use cache";
  cacheTag(TAGS.reviews, TAGS.products);
  cacheLife("minutes");

  const rows = await prisma.review.findMany({
    where: { isApproved: true, product: PUBLISHED },
    select: {
      id: true,
      authorName: true,
      rating: true,
      title: true,
      body: true,
      createdAt: true,
      product: { select: { name: true, slug: true } },
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  return rows.map((row) => ({
    id: row.id,
    authorName: row.authorName,
    rating: row.rating,
    title: row.title,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    productName: row.product.name,
    productSlug: row.product.slug,
  }));
}

export type ProductReview = {
  id: string;
  authorName: string;
  rating: number;
  title: string | null;
  body: string;
  createdAt: string;
};

export async function getProductReviews(
  productId: string,
  limit = 20,
): Promise<ProductReview[]> {
  "use cache";
  cacheTag(TAGS.reviews);
  cacheLife("minutes");

  const rows = await prisma.review.findMany({
    where: { productId, isApproved: true },
    select: {
      id: true,
      authorName: true,
      rating: true,
      title: true,
      body: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}
