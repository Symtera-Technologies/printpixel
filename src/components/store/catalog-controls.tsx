import Link from "next/link";
import { clsx } from "clsx";
import { PRODUCT_SORTS, type ProductSort } from "@/lib/catalog";

/**
 * Filtering and paging are a plain GET form and plain links -- no client
 * component, no router.push. That makes the whole catalogue shareable by URL,
 * crawlable, and working with JavaScript disabled, and it means each distinct
 * filter combination is a cacheable URL rather than client state.
 *
 * Styled from the storefront's tokens: square fields on the raised black of a
 * panel, 44px tall so they are targets on a phone, and the yellow focus ring
 * every other control on the site wears.
 */

const fieldClass =
  "h-11 w-full border border-border-subtle bg-surface px-3 text-[.9375rem] text-ink transition-colors placeholder:text-ink-soft hover:border-ink focus:border-ink focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-yellow";

const fieldLabelClass = "text-[.9375rem] font-medium text-ink";

/** A page number, a filter chip, a category: one square outlined target. */
const chipBase =
  "inline-flex min-h-11 items-center gap-2 border px-3.5 text-[.9375rem] transition-colors";
const chipIdle = "border-border-subtle text-ink hover:border-ink";
/** Where you are -- this page, this category -- is the one piece of paper in the row. */
const chipCurrent = "border-paper bg-paper font-bold text-black";

export type CatalogState = {
  q: string;
  category: string;
  brand: string;
  sort: ProductSort;
  inStock: boolean;
  page: number;
};

/** Builds a querystring, dropping anything that is at its default. */
export function catalogHref(
  basePath: string,
  state: CatalogState,
  overrides: Partial<CatalogState> = {},
): string {
  const next = { ...state, ...overrides };
  const params = new URLSearchParams();

  if (next.q) params.set("q", next.q);
  // On /category/[slug] the category lives in the path, so it is not a param.
  if (next.category && !basePath.startsWith("/category/")) {
    params.set("category", next.category);
  }
  // As with the category: on /brand/[slug] the brand is the path.
  if (next.brand && !basePath.startsWith("/brand/")) {
    params.set("brand", next.brand);
  }
  if (next.sort !== "newest") params.set("sort", next.sort);
  if (next.inStock) params.set("in-stock", "1");
  if (next.page > 1) params.set("page", String(next.page));

  const query = params.toString();
  return query ? `${basePath}?${query}` : basePath;
}

export function FilterBar({
  action,
  state,
  categories,
  brands = [],
  showCategory = true,
  showBrand = true,
}: {
  action: string;
  state: CatalogState;
  categories: { slug: string; name: string }[];
  brands?: { slug: string; name: string }[];
  showCategory?: boolean;
  showBrand?: boolean;
}) {
  return (
    <form
      method="get"
      action={action}
      // No panel around it: the fields are already boxes, and a box of boxes
      // above a sheet of pieces is one frame too many. The extra bottom
      // padding is the room the button's ink plates print into.
      className="flex flex-wrap items-end gap-x-4 gap-y-3 pb-2.5"
    >
      <div className="flex min-w-50 flex-1 flex-col gap-1.5 max-sm:basis-full">
        <label className={fieldLabelClass} htmlFor="q">
          Search
        </label>
        <input
          id="q"
          name="q"
          type="search"
          defaultValue={state.q}
          placeholder="Product name"
          className={fieldClass}
        />
      </div>

      {showCategory ? (
        <div className="flex min-w-0 flex-col gap-1.5 max-sm:flex-1">
          <label className={fieldLabelClass} htmlFor="category">
            Category
          </label>
          <select
            id="category"
            name="category"
            defaultValue={state.category}
            className={fieldClass}
          >
            <option value="">All categories</option>
            {categories.map((category) => (
              <option key={category.slug} value={category.slug}>
                {category.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {/* Offered only when there is a brand to pick: a shop that sells its own
          goods should not be given a dropdown with one item in it. */}
      {showBrand && brands.length > 0 ? (
        <div className="flex min-w-0 flex-col gap-1.5 max-sm:flex-1">
          <label className={fieldLabelClass} htmlFor="brand">
            Brand
          </label>
          <select
            id="brand"
            name="brand"
            defaultValue={state.brand}
            className={fieldClass}
          >
            <option value="">All brands</option>
            {brands.map((brand) => (
              <option key={brand.slug} value={brand.slug}>
                {brand.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-col gap-1.5 max-sm:flex-1">
        <label className={fieldLabelClass} htmlFor="sort">
          Sort
        </label>
        <select
          id="sort"
          name="sort"
          defaultValue={state.sort}
          className={fieldClass}
        >
          {PRODUCT_SORTS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {/*
        No "in stock only" box: everything here is printed to order, so it
        would be a control that never changes the list. The parameter itself
        still works (lib/catalog-params.ts) for a shop that stocks something.

        Any filter change starts again at page 1; omitting the param does that.
      */}
      <button type="submit" className="btn max-sm:w-full">
        Show products
      </button>
    </form>
  );
}

/**
 * The categories as links, not as a dropdown: one tap instead of three, and
 * real URLs a crawler can follow. `current` marks the one being looked at.
 */
export function CategoryRail({
  categories,
  current = "",
}: {
  categories: { slug: string; name: string; productCount: number }[];
  current?: string;
}) {
  const shoppable = categories.filter((category) => category.productCount > 0);
  if (shoppable.length === 0) return null;

  return (
    // On a phone five wrapped chips are a screen of their own, so the row
    // scrolls sideways there instead. The padding is room for the focus ring,
    // which the scroll container would otherwise clip.
    <nav
      aria-label="Categories"
      className="scroll-none flex gap-2 max-sm:-mx-1.5 max-sm:overflow-x-auto max-sm:p-1.5 sm:flex-wrap"
    >
      {shoppable.map((category) => {
        const isCurrent = category.slug === current;
        return (
          <Link
            key={category.slug}
            href={`/category/${category.slug}`}
            aria-current={isCurrent ? "page" : undefined}
            className={clsx(
              chipBase,
              "shrink-0 whitespace-nowrap",
              isCurrent ? chipCurrent : chipIdle,
            )}
          >
            {category.name}
            <span
              className={clsx("tabular-nums", !isCurrent && "text-ink-soft")}
            >
              {category.productCount}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

export function Pagination({
  basePath,
  state,
  pageCount,
}: {
  basePath: string;
  state: CatalogState;
  pageCount: number;
}) {
  if (pageCount <= 1) return null;

  const pages = Array.from({ length: pageCount }, (_, index) => index + 1);
  const boxClass = clsx(chipBase, "min-w-11 justify-center");
  const linkClass = clsx(boxClass, chipIdle);

  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center gap-2">
      {state.page > 1 ? (
        <Link
          href={catalogHref(basePath, state, { page: state.page - 1 })}
          rel="prev"
          className={linkClass}
        >
          Previous
        </Link>
      ) : null}

      {pages.map((page) =>
        page === state.page ? (
          <span
            key={page}
            aria-current="page"
            className={clsx(boxClass, chipCurrent)}
          >
            {page}
          </span>
        ) : (
          <Link
            key={page}
            href={catalogHref(basePath, state, { page })}
            className={linkClass}
          >
            {page}
          </Link>
        ),
      )}

      {state.page < pageCount ? (
        <Link
          href={catalogHref(basePath, state, { page: state.page + 1 })}
          rel="next"
          className={linkClass}
        >
          Next
        </Link>
      ) : null}
    </nav>
  );
}

/**
 * What is currently narrowing the list, and a way out of each one.
 *
 * The filter bar can say what it is set to, but only while you are looking at
 * it: four controls above a grid of twelve products, and nothing on the page
 * told you the reason you were seeing twelve. Worse, undoing one meant
 * working out which control to put back. These are that state, named in the
 * customer's words -- the category's name, not its slug -- and each one is a
 * link to the same view without it.
 *
 * The removal affordance is the whole chip rather than a small x, which on a
 * phone is the difference between a target you can hit and one you cannot.
 *
 * Every chip resets to page 1. Dropping a filter while staying on page 4 is
 * how you end up on an empty page of a longer list.
 */
export function AppliedFilters({
  basePath,
  state,
  categories,
  brands = [],
}: {
  basePath: string;
  state: CatalogState;
  categories: { slug: string; name: string }[];
  brands?: { slug: string; name: string }[];
}) {
  const named = (
    list: { slug: string; name: string }[],
    slug: string,
  ): string => list.find((item) => item.slug === slug)?.name ?? slug;

  const applied: { key: string; label: string; href: string }[] = [];

  if (state.q) {
    applied.push({
      key: "q",
      label: `“${state.q}”`,
      href: catalogHref(basePath, state, { q: "", page: 1 }),
    });
  }
  // On /category/[slug] and /brand/[slug] the value lives in the path, so
  // catalogHref cannot clear it and a chip offering to would do nothing.
  if (state.category && !basePath.startsWith("/category/")) {
    applied.push({
      key: "category",
      label: named(categories, state.category),
      href: catalogHref(basePath, state, { category: "", page: 1 }),
    });
  }
  if (state.brand && !basePath.startsWith("/brand/")) {
    applied.push({
      key: "brand",
      label: named(brands, state.brand),
      href: catalogHref(basePath, state, { brand: "", page: 1 }),
    });
  }
  if (state.inStock) {
    applied.push({
      key: "in-stock",
      label: "In stock",
      href: catalogHref(basePath, state, { inStock: false, page: 1 }),
    });
  }
  // Sort is not a filter -- it hides nothing -- so it gets no chip. Showing
  // one would invite "clear" to mean two different things.

  if (applied.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="sr-only">Filters applied</h2>

      {applied.map((filter) => (
        <Link
          key={filter.key}
          href={filter.href}
          className={clsx(
            chipBase,
            "border-ink text-ink hover:border-paper hover:bg-paper hover:text-black",
          )}
        >
          {filter.label}
          <span aria-hidden="true" className="text-xl leading-none">
            &times;
          </span>
          <span className="sr-only">, remove this filter</span>
        </Link>
      ))}

      {applied.length > 1 ? (
        <Link
          href={basePath}
          className="inline-flex min-h-11 items-center text-[.9375rem] text-ink-soft underline underline-offset-4 transition-colors hover:text-ink"
        >
          Clear all
        </Link>
      ) : null}
    </div>
  );
}
