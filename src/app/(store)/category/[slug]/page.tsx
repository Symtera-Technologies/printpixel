import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import {
  getBrandsWithProducts,
  getCategories,
  getCategoryBySlug,
  listProducts,
} from "@/lib/catalog";
import { getSettings } from "@/lib/settings";
import { parseCatalogParams } from "@/lib/catalog-params";
import {
  absoluteUrl,
  collectionPageJsonLd,
  getSeoSettings,
  socialCard,
} from "@/lib/seo";
import { ProductGrid } from "@/components/store/product-card";
import { ProductGridSkeleton } from "@/components/store/skeleton";
import {
  AppliedFilters,
  CategoryRail,
  FilterBar,
  Pagination,
  catalogHref,
} from "@/components/store/catalog-controls";
import { PageHeader, leadClass } from "@/components/store/breadcrumbs";
import { JsonLd } from "@/components/store/json-ld";

type Props = PageProps<"/category/[slug]">;

/** A sorted or searched view of the category, rather than the category. */
function isFiltered(state: ReturnType<typeof parseCatalogParams>): boolean {
  return (
    state.q !== "" ||
    state.brand !== "" ||
    state.sort !== "newest" ||
    state.inStock
  );
}

/**
 * Same rules as /products: the category itself is indexable page by page,
 * and the sorted and searched views of it are `noindex, follow`. See the
 * long note in app/(store)/products/page.tsx for why.
 */
export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const [{ slug }, raw] = await Promise.all([params, searchParams]);
  const category = await getCategoryBySlug(slug);
  if (!category) return { title: "Category not found" };

  const [settings, seo] = await Promise.all([getSettings(), getSeoSettings()]);
  const basePath = `/category/${category.slug}`;
  const state = parseCatalogParams(raw, category.slug);

  if (isFiltered(state)) {
    return {
      title: `${category.name} — ${settings.name}`,
      description: `Filtered view of ${category.name}.`,
      robots: { index: false, follow: true },
    };
  }

  const result = await listProducts({
    category: category.slug,
    sort: state.sort,
    page: state.page,
    pageSize: settings.pageSize,
  });

  const onPage = result.page > 1 ? ` (page ${result.page})` : "";
  const title = `${category.name}${onPage} — ${settings.name}`;
  const description =
    category.description ??
    `${result.total} ${result.total === 1 ? "product" : "products"} in ${category.name}, from ${settings.name}.`;

  const pageUrl = (page: number) =>
    absoluteUrl(catalogHref(basePath, { ...state, page }));

  return {
    title,
    description,
    alternates: { canonical: catalogHref(basePath, state) },
    ...socialCard({
      settings,
      seo,
      path: catalogHref(basePath, state),
      title,
      description,
    }),
    pagination: {
      ...(result.page > 1 ? { previous: pageUrl(result.page - 1) } : {}),
      ...(result.page < result.pageCount
        ? { next: pageUrl(result.page + 1) }
        : {}),
    },
  };
}

/**
 * The database reads sit inside <Suspense>, which is a deliberate trade-off.
 *
 * Reading above the boundary would make a draft or missing slug a real HTTP
 * 404, but on a prerendered route it also freezes the name, price and stock
 * into build-time HTML that tag invalidation never reaches -- an admin edit
 * then never shows up at all (measured: still stale after 80s and ~30
 * requests). A wrong price is a real problem; the status code on a nonexistent
 * URL is cosmetic by comparison, and Next already injects
 * `<meta name="robots" content="noindex">` so it stays out of search results.
 *
 * Forcing a blocking render does not recover the status either: the
 * prerendered *layout* shell is flushed before the page component runs, so the
 * 200 is already committed. Only making the whole (store) subtree blocking
 * would change it -- too high a price for a status code. In `next dev`, where
 * nothing is prerendered, these URLs do answer 404.
 *
 * If hard statuses are ever required, the documented route is a slug check in
 * proxy.ts, which runs before the response starts.
 */
export default function CategoryPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<CategorySkeleton />}>
      <CategoryBody params={params} searchParams={searchParams} />
    </Suspense>
  );
}

function CategorySkeleton() {
  return (
    <div className="space-y-10">
      {/* Trail, title and one line of description. */}
      <div aria-hidden="true" className="h-44" />
      <CategoryResultsSkeleton />
    </div>
  );
}

async function CategoryBody({ params, searchParams }: Props) {
  const { slug } = await params;
  const category = await getCategoryBySlug(slug);
  if (!category) notFound();

  const basePath = `/category/${category.slug}`;

  return (
    <div className="space-y-10">
      <PageHeader
        trail={[
          { name: "Home", path: "/" },
          { name: "All products", path: "/products" },
          { name: category.name, path: basePath },
        ]}
        title={category.name}
      >
        {category.description ? (
          <p className={leadClass}>{category.description}</p>
        ) : null}
        <p className="text-ink-soft" data-product-count={category.productCount}>
          {category.productCount}{" "}
          {category.productCount === 1 ? "product" : "products"}
        </p>
      </PageHeader>

      {/*
        The header above is already resolved, so the filtered grid streams in
        behind it instead of holding up the whole response.
      */}
      <Suspense fallback={<CategoryResultsSkeleton />}>
        <CategoryResults
          categorySlug={category.slug}
          categoryName={category.name}
          basePath={basePath}
          searchParams={searchParams}
        />
      </Suspense>
    </div>
  );
}

function CategoryResultsSkeleton() {
  return (
    <div className="space-y-6">
      {/* The rail and the form. */}
      <div aria-hidden="true" className="h-40 sm:h-36" />
      <ProductGridSkeleton />
    </div>
  );
}

async function CategoryResults({
  categorySlug,
  categoryName,
  basePath,
  searchParams,
}: {
  categorySlug: string;
  categoryName: string;
  basePath: string;
  searchParams: Props["searchParams"];
}) {
  const [raw, settings, categories, brands] = await Promise.all([
    searchParams,
    getSettings(),
    getCategories(),
    getBrandsWithProducts(),
  ]);

  const state = parseCatalogParams(raw, categorySlug);
  const result = await listProducts({
    q: state.q || undefined,
    category: categorySlug,
    brand: state.brand || undefined,
    sort: state.sort,
    inStock: state.inStock,
    page: state.page,
    pageSize: settings.pageSize,
  });

  const firstOnPage = (result.page - 1) * result.pageSize + 1;

  return (
    <div className="space-y-6">
      {/* The category as a described collection; a filtered view of it is
          noindex, so it is left undescribed. */}
      {isFiltered(state) || result.items.length === 0 ? null : (
        <JsonLd
          data={collectionPageJsonLd({
            path: catalogHref(basePath, state),
            name: categoryName,
            description: `${categoryName} at ${settings.name}.`,
            products: result.items,
            settings,
            startPosition: firstOnPage,
            total: result.total,
          })}
        />
      )}

      {/* The way sideways: the picker in the form would mean leaving the
          page anyway, so the other categories are links. */}
      <CategoryRail categories={categories} current={categorySlug} />

      <FilterBar
        action={basePath}
        state={state}
        categories={categories}
        // Brand does stay: "this category, by this maker" is a narrowing of
        // the page rather than a different page, and it is the pairing people
        // actually shop by.
        brands={brands}
        showCategory={false}
      />

      {/* Brand and in-stock can both be set here, so the same way out of
          them belongs here too. The category itself is the path, so it has
          no chip -- leaving it means leaving the page. */}
      <AppliedFilters
        basePath={basePath}
        state={state}
        categories={categories}
        brands={brands}
      />

      {result.items.length === 0 ? (
        <p className="max-w-[36rem] border border-border-subtle p-6 text-ink-soft">
          Nothing in {categoryName} matches that search.{" "}
          <Link href={basePath} className="text-ink underline underline-offset-4">
            Show everything in {categoryName}
          </Link>
          .
        </p>
      ) : (
        <>
          <ProductGrid
            products={result.items}
            currency={settings.currency}
            locale={settings.locale}
          />
          <Pagination
            basePath={basePath}
            state={{ ...state, page: result.page }}
            pageCount={result.pageCount}
          />
        </>
      )}
    </div>
  );
}
