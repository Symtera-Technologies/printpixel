import "server-only";
import { prisma } from "./prisma";
import { PRODUCT_STATUSES, type CustomisationInput } from "./validation";

type ProductStatus = (typeof PRODUCT_STATUSES)[number];

/**
 * The product list's filters, sort and bulk moves, in one place.
 *
 * They started on the page, which was fine while the page was the only thing
 * that needed them. The CSV export has to apply exactly the same filters --
 * "export" means "export what I am looking at", or it is a trap -- and the
 * bulk bar has to agree with both. One copy, like lib/orders-admin.ts.
 */

/**
 * The two stock questions worth filtering by, and what the dashboard's stock
 * tiles link to. Both ignore products that do not track inventory: a
 * made-to-order product sitting at zero is not a problem to fix.
 *
 * `where` is a function, not an object. The low-stock clause compares two
 * columns of the same row, which needs `prisma.productVariant.fields` -- and
 * touching that at module scope initialises the Prisma client while the route
 * is being prerendered, which the MariaDB adapter answers with a `Date.now()`
 * call and Next.js rejects as an unstable value. Built on demand, it runs
 * inside the request instead.
 */
export const STOCK_FILTERS = [
  {
    value: "low",
    label: "Low stock",
    where: () => ({
      trackInventory: true,
      variants: {
        some: {
          isActive: true,
          stock: { gt: 0, lte: prisma.productVariant.fields.lowStockAt },
        },
      },
    }),
  },
  {
    value: "out",
    label: "Sold out",
    where: () => ({ trackInventory: true, totalStock: 0 }),
  },
] as const;

/**
 * How the list can be ordered.
 *
 * "Recently edited" stays the default, because the usual reason to open this
 * screen is to carry on with what you were doing. The others are for the jobs
 * where the order is the point: pricing a range, or counting what is nearly
 * out.
 */
export const PRODUCT_SORTS = [
  { value: "", label: "Recently edited", orderBy: { updatedAt: "desc" } },
  { value: "name", label: "Name A-Z", orderBy: { name: "asc" } },
  { value: "cheapest", label: "Cheapest first", orderBy: { minPriceMinor: "asc" } },
  {
    value: "dearest",
    label: "Dearest first",
    orderBy: { minPriceMinor: "desc" },
  },
  { value: "stock", label: "Least stock first", orderBy: { totalStock: "asc" } },
  { value: "newest", label: "Newest first", orderBy: { createdAt: "desc" } },
] as const;

export type ProductQuery = {
  q?: string;
  status?: ProductStatus;
  categorySlug?: string;
  /** One of STOCK_FILTERS' values. */
  stock?: string;
};

export function productSort(value: string | undefined) {
  const found = PRODUCT_SORTS.find((sort) => sort.value === (value ?? ""));
  return found ?? PRODUCT_SORTS[0];
}

export function productWhere(query: ProductQuery) {
  const q = (query.q ?? "").trim();
  const stock = STOCK_FILTERS.find((filter) => filter.value === query.stock);

  return {
    ...(query.status ? { status: query.status } : {}),
    ...(query.categorySlug
      ? { categories: { some: { category: { slug: query.categorySlug } } } }
      : {}),
    ...(stock ? stock.where() : {}),
    ...(q
      ? {
          OR: [
            { name: { contains: q } },
            { variants: { some: { sku: { contains: q } } } },
          ],
        }
      : {}),
  };
}

// --------------------------------------------------------------------- bulk

export const BULK_PRODUCT_LIMIT = 200;

export type ProductBulkOp =
  | "PUBLISHED"
  | "DRAFT"
  | "ARCHIVED"
  | "feature"
  | "unfeature";

export type ProductBulkResult = {
  changed: number;
  /** Every slug touched, for the caller to invalidate. */
  slugs: string[];
  message: string;
};

/**
 * One move applied to the ticked products.
 *
 * Deliberately no delete: deleting a product is owner-only, irreversible, and
 * takes its images off disk one row at a time. A button that does that to
 * forty products at once is a mistake waiting for a mis-click, and the single
 * delete on the product's own screen is the right amount of friction.
 *
 * `publishedAt` follows the status the same way the product form does: the
 * first publish stamps it, going back to draft clears it, and a product
 * published before keeps its original date.
 */
export async function bulkProducts(
  ids: string[],
  op: ProductBulkOp,
): Promise<ProductBulkResult> {
  const wanted = [...new Set(ids)].slice(0, BULK_PRODUCT_LIMIT);

  const products = await prisma.product.findMany({
    where: { id: { in: wanted } },
    select: { id: true, slug: true, publishedAt: true },
  });
  if (products.length === 0) {
    return { changed: 0, slugs: [], message: "None of those products exist." };
  }

  const slugs = products.map((product) => product.slug);
  const now = new Date();

  if (op === "feature" || op === "unfeature") {
    const isFeatured = op === "feature";
    await prisma.product.updateMany({
      where: { id: { in: products.map((product) => product.id) } },
      data: { isFeatured },
    });

    return {
      changed: products.length,
      slugs,
      message: `${products.length} product${products.length === 1 ? "" : "s"} ${
        isFeatured ? "now show" : "no longer show"
      } in the featured row.`,
    };
  }

  // One update per row rather than updateMany: publishedAt depends on what
  // the row already held, which a single statement cannot express.
  await prisma.$transaction(
    products.map((product) =>
      prisma.product.update({
        where: { id: product.id },
        data: {
          status: op,
          publishedAt:
            op === "PUBLISHED" ? (product.publishedAt ?? now) : null,
        },
      }),
    ),
  );

  return {
    changed: products.length,
    slugs,
    message: `${products.length} product${products.length === 1 ? "" : "s"} moved to ${op.toLowerCase()}.`,
  };
}

// ------------------------------------------------------------------- export

/** The same ceiling as the order export, for the same reason. */
export const PRODUCT_EXPORT_LIMIT = 5_000;

export type ProductExportRow = {
  productName: string;
  slug: string;
  status: string;
  isFeatured: boolean;
  brand: string;
  categories: string;
  trackInventory: boolean;
  maxPerOrder: number;
  sku: string;
  variantLabel: string;
  priceMinor: number;
  compareAtMinor: number | null;
  costMinor: number | null;
  stock: number;
  lowStockAt: number;
  isActive: boolean;
  updatedAt: Date;
};

/**
 * One row per variant, not per product.
 *
 * The reason to export a catalogue is to work on prices and stock in a
 * spreadsheet, and those live on variants. A product-level file would have to
 * either average the prices or drop them, and neither is a thing anybody can
 * do anything with.
 */
export async function listProductsForExport(
  query: ProductQuery,
): Promise<ProductExportRow[]> {
  const products = await prisma.product.findMany({
    where: productWhere(query),
    orderBy: { name: "asc" },
    take: PRODUCT_EXPORT_LIMIT,
    select: {
      name: true,
      slug: true,
      status: true,
      isFeatured: true,
      trackInventory: true,
      maxPerOrder: true,
      brand: { select: { name: true } },
      categories: {
        orderBy: { position: "asc" },
        select: { category: { select: { name: true } } },
      },
      variants: {
        orderBy: { position: "asc" },
        select: {
          sku: true,
          label: true,
          priceMinor: true,
          compareAtMinor: true,
          costMinor: true,
          stock: true,
          lowStockAt: true,
          isActive: true,
          updatedAt: true,
        },
      },
    },
  });

  return products.flatMap((product) =>
    product.variants.map((variant) => ({
      productName: product.name,
      slug: product.slug,
      status: product.status,
      isFeatured: product.isFeatured,
      brand: product.brand?.name ?? "",
      categories: product.categories
        .map((entry) => entry.category.name)
        .join(" | "),
      trackInventory: product.trackInventory,
      maxPerOrder: product.maxPerOrder,
      sku: variant.sku,
      variantLabel: variant.label,
      priceMinor: variant.priceMinor,
      compareAtMinor: variant.compareAtMinor,
      costMinor: variant.costMinor,
      stock: variant.stock,
      lowStockAt: variant.lowStockAt,
      isActive: variant.isActive,
      updatedAt: variant.updatedAt,
    })),
  );
}

// ------------------------------------------------------------ customisation

/**
 * Writes a product's minimum, mockup and print areas as one change.
 *
 * The areas are diffed against the rows the product already has rather than
 * deleted and written again. A cart's placement points at a PrintArea row, and
 * the delete cascades: replacing every row on every save would strip the
 * artwork placement out of every basket each time somebody nudged a rectangle.
 * Only an area the admin actually took out goes, and the carts that chose it
 * lose that print. Placed orders are untouched either way -- OrderItemPrint
 * holds its own copy of the side, the name and the rectangle.
 *
 * An id that is not one of this product's rows is treated as a new row, so a
 * hand-made POST cannot edit another product's areas.
 */
export async function saveProductCustomisation(
  productId: string,
  input: CustomisationInput,
): Promise<{ created: number; removed: number }> {
  return prisma.$transaction(async (tx) => {
    const existing = new Set(
      (
        await tx.printArea.findMany({
          where: { productId },
          select: { id: true },
        })
      ).map((row) => row.id),
    );

    const kept = input.areas
      .map((area) => area.id)
      .filter((id) => existing.has(id));
    const { count: removed } = await tx.printArea.deleteMany({
      where: { productId, id: { notIn: kept } },
    });

    let created = 0;
    for (const [position, area] of input.areas.entries()) {
      const data = {
        side: area.side,
        name: area.name,
        x: area.x,
        y: area.y,
        w: area.w,
        h: area.h,
        position,
      };

      if (existing.has(area.id)) {
        await tx.printArea.update({ where: { id: area.id }, data });
      } else {
        await tx.printArea.create({ data: { ...data, productId } });
        created += 1;
      }
    }

    await tx.product.update({
      where: { id: productId },
      data: { minOrderQty: input.minOrderQty, mockup: input.mockup },
    });

    return { created, removed };
  });
}
