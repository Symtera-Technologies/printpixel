import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import {
  getBrandsWithProducts,
  getCategories,
  listProducts,
} from "@/lib/catalog";
import { getSettings } from "@/lib/settings";
import {
  absoluteUrl,
  collectionPageJsonLd,
  getSeoSettings,
  socialCard,
  storeFaqs,
} from "@/lib/seo";
import { parseCatalogParams } from "@/lib/catalog-params";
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
import { FaqSection } from "@/components/store/faq";
import { JsonLd } from "@/components/store/json-ld";

type Props = PageProps<"/products">;

const TRAIL = [
  { name: "Home", path: "/" },
  { name: "All products", path: "/products" },
];

/** True when the URL is a filtered view rather than the catalogue itself. */
function isFiltered(state: ReturnType<typeof parseCatalogParams>): boolean {
  return (
    state.q !== "" ||
    state.category !== "" ||
    state.brand !== "" ||
    state.sort !== "newest" ||
    state.inStock
  );
}

/**
 * Reads searchParams, so this resolves at request time rather than at build.
 * That is deliberate and it is what the rest of the page already does: the
 * grid streams too, so the static shell is unaffected, and Next blocks on
 * metadata for crawlers specifically so they still receive it in <head>.
 *
 * What it buys is the difference between one indexable catalogue and a few
 * thousand near-identical ones. Every combination of filter, sort and page is
 * a real URL here -- that is the price of a catalogue that works without
 * JavaScript -- so each one has to say what it is:
 *
 *   /products            indexable, canonical to itself
 *   /products?page=3     indexable, canonical to itself, prev/next to its neighbours
 *   /products?sort=name  noindex, follow -- the same products in a different order
 *   /products?q=mugs     noindex, follow -- a search result, not a page of the shop
 *
 * `follow` on the excluded ones matters as much as the `noindex`: the links
 * out of a filtered page still lead to products, and they are often how a
 * crawler reaches something buried on page three.
 *
 * Canonicalising page 3 back to page 1 would be the other obvious move and it
 * is a trap: it tells Google page 3 is a duplicate, and products that only
 * appear there lose their one internal link.
 */
export async function generateMetadata({
  searchParams,
}: Props): Promise<Metadata> {
  const [raw, settings, seo] = await Promise.all([
    searchParams,
    getSettings(),
    getSeoSettings(),
  ]);
  const state = parseCatalogParams(raw);
  const filtered = isFiltered(state);

  if (filtered) {
    return {
      title: state.q
        ? `Search: ${state.q} — ${settings.name}`
        : `All products — ${settings.name}`,
      description: `Filtered view of the ${settings.name} catalogue.`,
      robots: { index: false, follow: true },
    };
  }

  // Cached read, and the page body asks for the same thing a moment later:
  // the second call is a cache hit, not a second trip to MySQL.
  const result = await listProducts({
    sort: state.sort,
    page: state.page,
    pageSize: settings.pageSize,
  });

  const onPage = result.page > 1 ? ` (page ${result.page})` : "";
  const title = `All products${onPage} — ${settings.name}`;
  const description =
    result.page > 1
      ? `Page ${result.page} of ${result.pageCount} of everything ${settings.name} prints.`
      : `All ${result.total} products ${settings.name} prints. Upload your artwork, see it on the product, and pay in cash on delivery.`;

  const pageUrl = (page: number) =>
    absoluteUrl(catalogHref("/products", { ...state, page }));

  return {
    title,
    description,
    alternates: { canonical: catalogHref("/products", state) },
    ...socialCard({
      settings,
      seo,
      path: catalogHref("/products", state),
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
 * `searchParams` is request-time data: awaiting it at the top of the page would
 * make the whole route dynamic. Awaiting it inside <Suspense> instead keeps the
 * heading and the skeletons in the prerendered shell, and only the controls
 * and the grid stream in.
 */
export default function ProductsPage({ searchParams }: Props) {
  return (
    <div className="space-y-10">
      <PageHeader trail={TRAIL} title="All products">
        {/* The sentence that answers "what is this page", for a snippet or an
            assistant that quotes a single paragraph. */}
        <p className={leadClass}>
          Everything we print, with prices for the standard options. Upload
          your artwork on any product page to see it on the product before you
          order.
        </p>
      </PageHeader>

      <Suspense fallback={<FilterBarShell />}>
        <Filters searchParams={searchParams} />
      </Suspense>

      <Suspense fallback={<ProductGridSkeleton />}>
        <Results searchParams={searchParams} />
      </Suspense>

      <Suspense fallback={null}>
        <BrandLinks />
      </Suspense>

      <Suspense fallback={null}>
        <CatalogFaqs />
      </Suspense>
    </div>
  );
}

/** The space the rail and the form will take, so the grid does not jump. */
function FilterBarShell() {
  return <div aria-hidden="true" className="h-40 sm:h-36" />;
}

async function Filters({
  searchParams,
}: {
  searchParams: Props["searchParams"];
}) {
  const [raw, categories, brands] = await Promise.all([
    searchParams,
    getCategories(),
    getBrandsWithProducts(),
  ]);
  const state = parseCatalogParams(raw);

  return (
    <div className="space-y-5">
      {/* The rail comes first: most people arrive wanting a kind of thing --
          boxes, banners, shirts -- and a category is one tap where the form
          below is three. */}
      <CategoryRail categories={categories} current={state.category} />

      <FilterBar
        action="/products"
        state={state}
        categories={categories}
        brands={brands}
      />

      {/* Directly under the controls that set them, which is where someone
          looks when the grid is shorter than they expected. */}
      <AppliedFilters
        basePath="/products"
        state={state}
        categories={categories}
        brands={brands}
      />
    </div>
  );
}

/**
 * The brands, as real links below the grid: a <select> is invisible to a
 * crawler, so without them the brand pages would be reachable from nowhere.
 * Renders nothing for a shop that sells only its own work.
 */
async function BrandLinks() {
  const brands = await getBrandsWithProducts();
  if (brands.length === 0) return null;

  return (
    <nav
      aria-label="Brands"
      className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border-subtle pt-5 text-[.9375rem]"
    >
      <span className="text-ink-soft">Brands</span>
      {brands.map((brand) => (
        <Link
          key={brand.slug}
          href={`/brand/${brand.slug}`}
          className="inline-flex min-h-11 items-center text-ink underline underline-offset-4"
        >
          {brand.name}
        </Link>
      ))}
    </nav>
  );
}

async function CatalogFaqs() {
  const [settings, seo] = await Promise.all([getSettings(), getSeoSettings()]);
  return (
    <FaqSection
      faqs={storeFaqs(settings, seo)}
      heading="Before you order"
      intro="Payment, delivery and what happens once an order is placed."
    />
  );
}

async function Results({
  searchParams,
}: {
  searchParams: Props["searchParams"];
}) {
  const [raw, settings] = await Promise.all([searchParams, getSettings()]);
  const state = parseCatalogParams(raw);

  const result = await listProducts({
    q: state.q || undefined,
    category: state.category || undefined,
    brand: state.brand || undefined,
    sort: state.sort,
    inStock: state.inStock,
    page: state.page,
    pageSize: settings.pageSize,
  });

  if (result.items.length === 0) {
    return (
      <div className="max-w-[36rem] space-y-3 border border-border-subtle p-6">
        <h2 className="font-display text-2xl leading-none font-extrabold text-ink [font-stretch:75%]">
          No products match
          {state.q ? <> &ldquo;{state.q}&rdquo;</> : " those filters"}
        </h2>
        <p className="text-ink-soft">
          Try a shorter word, or{" "}
          <Link href="/products" className="text-ink underline underline-offset-4">
            see the whole catalogue
          </Link>
          . If what you need is not something we list,{" "}
          <Link
            href="/p/custom-quote"
            className="text-ink underline underline-offset-4"
          >
            request a quote
          </Link>
          .
        </p>
      </div>
    );
  }

  const firstOnPage = (result.page - 1) * result.pageSize + 1;
  const lastOnPage = firstOnPage + result.items.length - 1;

  return (
    <div className="space-y-6">
      {/*
       * The grid, described: what each card is, in the order it is shown, with
       * positions counted from the start of the catalogue rather than from the
       * top of this page. Only the unfiltered listing is described -- a search
       * result is noindex, and marking it up would be describing a page nobody
       * is meant to land on.
       */}
      {isFiltered(state) ? null : (
        <JsonLd
          data={collectionPageJsonLd({
            path: catalogHref("/products", state),
            name: `All products${result.page > 1 ? `, page ${result.page}` : ""}`,
            description: `Everything ${settings.name} prints.`,
            products: result.items,
            settings,
            startPosition: firstOnPage,
            total: result.total,
          })}
        />
      )}

      <p className="text-ink-soft">
        Showing{" "}
        <span className="font-bold tabular-nums text-ink">
          {firstOnPage}–{lastOnPage}
        </span>{" "}
        of{" "}
        <span className="font-bold tabular-nums text-ink">{result.total}</span>
        {state.q ? (
          <>
            {" "}
            for <strong className="font-bold text-ink">{state.q}</strong>
          </>
        ) : null}
      </p>

      <ProductGrid
        products={result.items}
        currency={settings.currency}
        locale={settings.locale}
      />

      <Pagination
        basePath="/products"
        // `result.page` rather than `state.page`: a ?page= past the end is
        // clamped to the last real page, and the controls must agree.
        state={{ ...state, page: result.page }}
        pageCount={result.pageCount}
      />
    </div>
  );
}
