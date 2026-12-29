import { PRODUCT_SORTS, type ProductSort } from "./catalog";
import type { CatalogState } from "@/components/store/catalog-controls";

/**
 * Search params arrive as untrusted strings and go straight into a Cache
 * Function's cache key, so they are normalised to a small closed set here.
 * Without that, `?sort=<anything>` would mint a new cache entry per unique
 * value -- an easy way for a stranger to fill the cache.
 */

const SORTS = new Set(PRODUCT_SORTS.map((option) => option.value));

type RawParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export function parseCatalogParams(
  raw: RawParams,
  fallbackCategory = "",
  fallbackBrand = "",
): CatalogState {
  const sort = first(raw["sort"]);
  const page = Number.parseInt(first(raw["page"]), 10);

  return {
    // A long query is pointless to search for and pointless to cache.
    q: first(raw["q"]).trim().slice(0, 80),
    category: first(raw["category"]).trim().slice(0, 120) || fallbackCategory,
    // Same treatment as the category: on /brand/[slug] the brand comes from
    // the path, and a param is only how the shop-wide filter carries it.
    brand: first(raw["brand"]).trim().slice(0, 120) || fallbackBrand,
    sort: SORTS.has(sort as ProductSort) ? (sort as ProductSort) : "newest",
    inStock: first(raw["in-stock"]) === "1",
    page: Number.isFinite(page) && page > 1 ? Math.min(page, 10_000) : 1,
  };
}
