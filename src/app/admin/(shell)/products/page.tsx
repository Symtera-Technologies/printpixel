import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import { PRODUCT_STATUSES } from "@/lib/validation";
import {
  Badge,
  Card,
  EmptyState,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "@/components/ui/form";
import { SelectAll } from "@/components/admin/bulk";
import {
  PRODUCT_SORTS,
  STOCK_FILTERS,
  productSort,
  productWhere,
} from "@/lib/products-admin";
import { BulkProductForm } from "./bulk-form";
import { bulkProductAction } from "./actions";

export const metadata: Metadata = { title: "Products" };

const PAGE_SIZE = 20;

type SearchParams = Promise<{
  q?: string;
  status?: string;
  category?: string;
  /** "low" or "out"; see STOCK_FILTERS in lib/products-admin.ts. */
  stock?: string;
  /** One of PRODUCT_SORTS' values; empty is "recently edited". */
  sort?: string;
  page?: string;
}>;

export default function ProductsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
            Products
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Prices and stock live on variants, not the product.
          </p>
        </div>
        <Link href="/admin/products/new" className={buttonClass}>
          New product
        </Link>
      </header>

      {/* A plain GET form, so filtering works without client JavaScript and
          every filtered view has a shareable URL. */}
      <Suspense
        fallback={
          <div className="h-16 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <Filters searchParams={searchParams} />
      </Suspense>

      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <ProductTable searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Filters({ searchParams }: { searchParams: SearchParams }) {
  // Before the query, not after it, for two reasons. It is an admin read, so
  // it belongs behind the guard like every other one -- and reading the
  // session is what tells Next this subtree cannot be prerendered. Without it,
  // a staged shell re-render resolves searchParams, runs the category query,
  // and the MariaDB adapter's connection health check trips the
  // `Date.now()`-while-prerendering error.
  await requireAdmin();

  const {
    q = "",
    status = "",
    category = "",
    stock = "",
    sort = "",
  } = await searchParams;
  const categories = await prisma.category.findMany({
    orderBy: { name: "asc" },
    select: { slug: true, name: true },
  });

  // The export takes the filters, not the page: whatever this screen is
  // showing, every page of it, is what the spreadsheet gets. The sort is left
  // out -- a spreadsheet does its own sorting.
  const exportParams = new URLSearchParams();
  if (q) exportParams.set("q", q);
  if (status) exportParams.set("status", status);
  if (category) exportParams.set("category", category);
  if (stock) exportParams.set("stock", stock);
  const exportHref = exportParams.toString()
    ? `/admin/products/export?${exportParams}`
    : "/admin/products/export";

  return (
    <Card className="p-4">
      <form method="get" className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1">
          <label
            htmlFor="q"
            className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400"
          >
            Search name or SKU
          </label>
          <input
            id="q"
            name="q"
            defaultValue={q}
            placeholder="e.g. merino"
            className={inputClass}
          />
        </div>

        <div>
          <label
            htmlFor="status"
            className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400"
          >
            Status
          </label>
          <select
            id="status"
            name="status"
            defaultValue={status}
            className={inputClass}
          >
            <option value="">All</option>
            {PRODUCT_STATUSES.map((value) => (
              <option key={value} value={value}>
                {value.charAt(0) + value.slice(1).toLowerCase()}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="category"
            className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400"
          >
            Category
          </label>
          <select
            id="category"
            name="category"
            defaultValue={category}
            className={inputClass}
          >
            <option value="">All</option>
            {categories.map((item) => (
              <option key={item.slug} value={item.slug}>
                {item.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="stock"
            className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400"
          >
            Stock
          </label>
          <select
            id="stock"
            name="stock"
            defaultValue={stock}
            className={inputClass}
          >
            <option value="">Any</option>
            {STOCK_FILTERS.map((filter) => (
              <option key={filter.value} value={filter.value}>
                {filter.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="sort"
            className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400"
          >
            Order
          </label>
          <select
            id="sort"
            name="sort"
            defaultValue={sort}
            className={inputClass}
          >
            {PRODUCT_SORTS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <button type="submit" className={secondaryButtonClass}>
          Apply
        </button>
        <Link
          href="/admin/products"
          className="px-1 py-2 text-sm text-zinc-500 hover:underline dark:text-zinc-400"
        >
          Reset
        </Link>
      </form>

      {/* A plain link, so it downloads with scripting off like everything
          else here. Outside the filter form on purpose: inside it, the
          browser would submit the filters to /admin/products instead. */}
      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-zinc-200 pt-3 dark:border-zinc-800">
        <a href={exportHref} className={secondaryButtonClass} download>
          Export CSV
        </a>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          One row per variant, with prices, costs and stock -- the shape a
          spreadsheet can total.
        </span>
      </div>
    </Card>
  );
}

async function ProductTable({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();

  const params = await searchParams;
  const query = (params.q ?? "").trim();
  const status = PRODUCT_STATUSES.find((value) => value === params.status);
  const categorySlug = (params.category ?? "").trim();
  const stock = STOCK_FILTERS.find((filter) => filter.value === params.stock);
  const sort = productSort(params.sort);
  const page = Math.max(1, Number(params.page ?? "1") || 1);

  // Shared with the CSV export, so "export" always means "export what I am
  // looking at". See lib/products-admin.ts.
  const where = productWhere({
    q: query,
    status,
    categorySlug,
    stock: stock?.value,
  });

  const [settings, total, products] = await Promise.all([
    getSettings(),
    prisma.product.count({ where }),
    prisma.product.findMany({
      where,
      orderBy: sort.orderBy,
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        isFeatured: true,
        minPriceMinor: true,
        maxPriceMinor: true,
        totalStock: true,
        trackInventory: true,
        minOrderQty: true,
        categories: {
          select: { category: { select: { name: true } } },
          orderBy: { position: "asc" },
        },
        images: {
          orderBy: { position: "asc" },
          take: 1,
          select: { path: true, alt: true },
        },
        _count: { select: { variants: true } },
      },
    }),
  ]);

  if (total === 0) {
    return (
      <Card>
        <EmptyState>
          {query || status || categorySlug || stock
            ? "No products match those filters."
            : "No products yet. Create your first one."}
        </EmptyState>
      </Card>
    );
  }

  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const pageLink = (target: number) => {
    const next = new URLSearchParams();
    if (query) next.set("q", query);
    if (status) next.set("status", status);
    if (categorySlug) next.set("category", categorySlug);
    if (stock) next.set("stock", stock.value);
    if (sort.value) next.set("sort", sort.value);
    if (target > 1) next.set("page", String(target));
    const suffix = next.toString();
    return suffix ? `/admin/products?${suffix}` : "/admin/products";
  };

  return (
    <div className="flex flex-col gap-3">
      <BulkProductForm action={bulkProductAction}>
        <Card className="scroll-slim overflow-x-auto p-0">
          <table className="w-full min-w-3xl text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-left dark:border-zinc-800 dark:bg-zinc-950">
              <tr>
                <th className="w-10 px-4 py-2.5">
                  <SelectAll
                    field="ids"
                    label="Select every product on this page"
                  />
                </th>
                <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
                  Product
                </th>
                <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
                  Category
                </th>
                <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
                  Price
                </th>
                <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
                  Stock
                </th>
                <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => {
                const image = product.images[0];
                const priceLabel =
                  product.minPriceMinor === product.maxPriceMinor
                    ? formatMoney(
                        product.minPriceMinor,
                        settings.currency,
                        settings.locale,
                      )
                    : `${formatMoney(product.minPriceMinor, settings.currency, settings.locale)} - ${formatMoney(product.maxPriceMinor, settings.currency, settings.locale)}`;

                return (
                  <tr
                    key={product.id}
                    className="border-b border-zinc-100 last:border-0 dark:border-zinc-800"
                  >
                    <td className="px-4 py-3 align-top">
                      <input
                        type="checkbox"
                        name="ids"
                        value={product.id}
                        aria-label={`Select ${product.name}`}
                        className="size-4 rounded border-zinc-300 dark:border-zinc-700"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="size-10 shrink-0 overflow-hidden rounded-md bg-zinc-100 dark:bg-zinc-800">
                          {image ? (
                            <Image
                              src={image.path}
                              alt={image.alt ?? ""}
                              width={40}
                              height={40}
                              className="size-10 object-cover"
                            />
                          ) : null}
                        </div>
                        <div className="min-w-0">
                          <Link
                            href={`/admin/products/${product.id}`}
                            className="font-medium text-zinc-900 hover:underline dark:text-zinc-100"
                          >
                            {product.name}
                          </Link>
                          <p className="text-xs text-zinc-500 dark:text-zinc-400">
                            {product._count.variants} variant
                            {product._count.variants === 1 ? "" : "s"}
                            {product.isFeatured ? " - featured" : ""}
                            {/* Only where there is one: "minimum 1" on every
                                row would bury the rows that have a floor. */}
                            {product.minOrderQty > 1
                              ? ` - minimum order ${product.minOrderQty}`
                              : ""}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                      {/* The main one, then how many more, rather than a list
                        that would wrap the row to three lines on a product
                        that sits in five categories. */}
                      {product.categories.length === 0
                        ? "Uncategorised"
                        : product.categories[0].category.name}
                      {product.categories.length > 1 ? (
                        <span className="ml-1 text-zinc-400 dark:text-zinc-500">
                          +{product.categories.length - 1}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-zinc-600 dark:text-zinc-400">
                      {priceLabel}
                    </td>
                    <td className="px-4 py-3">
                      {!product.trackInventory ? (
                        <Badge tone="green">Made to order</Badge>
                      ) : product.totalStock === 0 ? (
                        <Badge tone="red">Sold out</Badge>
                      ) : (
                        <span className="text-zinc-600 dark:text-zinc-400">
                          {product.totalStock}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {product.status === "PUBLISHED" ? (
                        <Badge tone="green">Published</Badge>
                      ) : product.status === "DRAFT" ? (
                        <Badge tone="amber">Draft</Badge>
                      ) : (
                        <Badge>Archived</Badge>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      </BulkProductForm>

      <div className="flex items-center justify-between text-sm text-zinc-500 dark:text-zinc-400">
        <span>
          {total} product{total === 1 ? "" : "s"} - page {page} of {lastPage}
        </span>
        <div className="flex gap-2">
          {page > 1 ? (
            <Link href={pageLink(page - 1)} className={secondaryButtonClass}>
              Previous
            </Link>
          ) : null}
          {page < lastPage ? (
            <Link href={pageLink(page + 1)} className={secondaryButtonClass}>
              Next
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
}
