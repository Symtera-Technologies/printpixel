import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import {
  getBrandBySlug,
  getCategories,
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
  FilterBar,
  Pagination,
  catalogHref,
} from "@/components/store/catalog-controls";
import { Breadcrumbs, leadClass } from "@/components/store/breadcrumbs";
import { JsonLd } from "@/components/store/json-ld";

type Props = PageProps<"/brand/[slug]">;

/** A sorted, searched or category-narrowed view of the brand, not the brand. */
function isFiltered(state: ReturnType<typeof parseCatalogParams>): boolean {
  return (
    state.q !== "" ||
    state.category !== "" ||
    state.sort !== "newest" ||
    state.inStock
  );
}

/**
 * Same indexing rules as /products and /category/[slug]: the brand itself is
 * indexable page by page, every filtered view of it is `noindex, follow`. The
 * long version of why is in app/(store)/products/page.tsx.
 */
export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const [{ slug }, raw] = await Promise.all([params, searchParams]);
  const brand = await getBrandBySlug(slug);
  if (!brand) return { title: "Brand not found" };

  const [settings, seo] = await Promise.all([getSettings(), getSeoSettings()]);
  const basePath = `/brand/${brand.slug}`;
  const state = parseCatalogParams(raw, "", brand.slug);

  if (isFiltered(state)) {
    return {
      title: `${brand.name} — ${settings.name}`,
      description: `Filtered view of ${brand.name}.`,
      robots: { index: false, follow: true },
    };
  }

  const result = await listProducts({
    brand: brand.slug,
    sort: state.sort,
    page: state.page,
    pageSize: settings.pageSize,
  });

  const onPage = result.page > 1 ? ` (page ${result.page})` : "";
  const title = `${brand.name}${onPage} — ${settings.name}`;
  const description =
    brand.description ??
    `${result.total} ${result.total === 1 ? "product" : "products"} by ${brand.name}, from ${settings.name}.`;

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
 * The reads sit inside <Suspense> for the same reason the category page's do:
 * above the boundary they would freeze prices and stock into prerendered HTML
 * that tag invalidation never reaches. The trade-off -- a missing slug answers
 * 200 with `noindex` under `next start` rather than a hard 404 -- is argued at
 * length in app/(store)/category/[slug]/page.tsx.
 */
export default function BrandPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<BrandSkeleton />}>
      <BrandBody params={params} searchParams={searchParams} />
    </Suspense>
  );
}

function BrandSkeleton() {
  return (
    <div className="space-y-10">
      <div aria-hidden="true" className="h-44" />
      <BrandResultsSkeleton />
    </div>
  );
}

async function BrandBody({ params, searchParams }: Props) {
  const { slug } = await params;
  const brand = await getBrandBySlug(slug);
  if (!brand) notFound();

  const basePath = `/brand/${brand.slug}`;

  return (
    <div className="space-y-10">
      <Breadcrumbs
        trail={[
          { name: "Home", path: "/" },
          { name: "All products", path: "/products" },
          { name: brand.name, path: basePath },
        ]}
      />

      <header className="flex flex-wrap items-start gap-5">
        {/* `unoptimized`, as everywhere a shop-supplied logo is drawn: these
            are already small files, and a brand mark is the kind of flat art
            that re-encoding makes worse rather than smaller. */}
        {brand.logoPath ? (
          <span className="relative size-20 shrink-0 overflow-hidden bg-paper">
            <Image
              src={brand.logoPath}
              alt={brand.name}
              fill
              sizes="80px"
              className="object-contain p-2"
              unoptimized
            />
          </span>
        ) : null}

        <div className="min-w-0 space-y-3">
          <h1 className="reg font-display text-[clamp(2.6rem,5.2vw,4.75rem)] leading-[.94] font-extrabold tracking-[-.012em] text-ink [font-stretch:75%]">
            {brand.name}
          </h1>
          {brand.description ? (
            <p className={leadClass}>
              {brand.description}
            </p>
          ) : null}
          <p className="text-ink-soft" data-product-count={brand.productCount}>
            {brand.productCount}{" "}
            {brand.productCount === 1 ? "product" : "products"}
          </p>
          {/*
           * `rel="nofollow noopener"` on an outbound brand site: the shop is
           * vouching for the goods, not for whatever is on someone else's
           * domain next month. Validation already refused anything that is
           * not http(s), so this href cannot be a script URL.
           */}
          {brand.website ? (
            <p>
              <a
                href={brand.website}
                rel="nofollow noopener"
                target="_blank"
                className="text-ink underline underline-offset-4"
              >
                Visit {brand.name}
              </a>
            </p>
          ) : null}
        </div>
      </header>

      <Suspense fallback={<BrandResultsSkeleton />}>
        <BrandResults
          brandSlug={brand.slug}
          brandName={brand.name}
          basePath={basePath}
          searchParams={searchParams}
        />
      </Suspense>
    </div>
  );
}

function BrandResultsSkeleton() {
  return (
    <div className="space-y-6">
      <div aria-hidden="true" className="h-24" />
      <ProductGridSkeleton />
    </div>
  );
}

async function BrandResults({
  brandSlug,
  brandName,
  basePath,
  searchParams,
}: {
  brandSlug: string;
  brandName: string;
  basePath: string;
  searchParams: Props["searchParams"];
}) {
  const [raw, settings, categories] = await Promise.all([
    searchParams,
    getSettings(),
    getCategories(),
  ]);

  const state = parseCatalogParams(raw, "", brandSlug);
  const result = await listProducts({
    q: state.q || undefined,
    brand: brandSlug,
    category: state.category || undefined,
    sort: state.sort,
    inStock: state.inStock,
    page: state.page,
    pageSize: settings.pageSize,
  });

  const firstOnPage = (result.page - 1) * result.pageSize + 1;

  return (
    <div className="space-y-6">
      {isFiltered(state) || result.items.length === 0 ? null : (
        <JsonLd
          data={collectionPageJsonLd({
            path: catalogHref(basePath, state),
            name: brandName,
            description: `${brandName} at ${settings.name}.`,
            products: result.items,
            settings,
            startPosition: firstOnPage,
            total: result.total,
          })}
        />
      )}

      {/* The brand picker is dropped -- it is this page -- and the category
          one stays, because narrowing a brand by category is the same kind of
          move as narrowing a category by brand. */}
      <FilterBar
        action={basePath}
        state={state}
        categories={categories}
        showBrand={false}
      />

      {result.items.length === 0 ? (
        <p className="max-w-[36rem] border border-border-subtle p-6 text-ink-soft">
          Nothing by {brandName} matches those filters.{" "}
          <Link href={basePath} className="text-ink underline underline-offset-4">
            Show everything by {brandName}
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
