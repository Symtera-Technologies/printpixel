import type { MetadataRoute } from "next";
import { cacheLife, cacheTag } from "next/cache";
import {
  listSitemapBrands,
  listSitemapCategories,
  listSitemapPages,
  listSitemapProducts,
} from "@/lib/catalog";
import { TAGS } from "@/lib/cache-tags";
import { absoluteUrl, siteUrl } from "@/lib/seo";

/**
 * Only published products, active categories and published pages are listed --
 * the same filters the storefront routes use. Listing a draft here would point
 * crawlers at a URL that answers not-found.
 *
 * Tagged so publishing a product adds it to the sitemap immediately rather
 * than whenever the cacheLife window happens to lapse.
 *
 * Each product carries its own lastModified, and its first photo when it has
 * one. Most of this catalogue is drawn from mockups and has none; for a
 * product that does, the image extension is what gets it into image search.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  "use cache";
  cacheTag(TAGS.products, TAGS.categories, TAGS.brands, TAGS.pages);
  cacheLife("hours");

  const base = siteUrl();
  const [products, categories, brands, pages] = await Promise.all([
    listSitemapProducts(),
    listSitemapCategories(),
    listSitemapBrands(),
    listSitemapPages(),
  ]);

  // The newest product edit, so the listing pages do not claim a lastmod of
  // "right now" on every build.
  const catalogueTouched = products.reduce(
    (latest, product) =>
      product.updatedAt > latest ? product.updatedAt : latest,
    new Date(0).toISOString(),
  );

  return [
    {
      url: `${base}/`,
      lastModified: catalogueTouched,
      changeFrequency: "daily",
      priority: 1,
    },
    {
      url: `${base}/products`,
      lastModified: catalogueTouched,
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      url: `${base}/sale`,
      lastModified: catalogueTouched,
      changeFrequency: "daily",
      priority: 0.6,
    },
    ...categories.map((category) => ({
      url: `${base}/category/${category.slug}`,
      lastModified: category.updatedAt,
      changeFrequency: "daily" as const,
      priority: 0.8,
    })),
    // Below the categories: a brand page is a real subject page, but a shop's
    // own departments are the structure a crawler should read first.
    ...brands.map((brand) => ({
      url: `${base}/brand/${brand.slug}`,
      lastModified: brand.updatedAt,
      changeFrequency: "weekly" as const,
      priority: 0.7,
      ...(brand.image ? { images: [absoluteUrl(brand.image)] } : {}),
    })),
    ...products.map((product) => ({
      url: `${base}/products/${product.slug}`,
      lastModified: product.updatedAt,
      changeFrequency: "daily" as const,
      priority: 0.7,
      ...(product.image ? { images: [absoluteUrl(product.image)] } : {}),
    })),
    ...pages.map((page) => ({
      url: `${base}/p/${page.slug}`,
      lastModified: page.updatedAt,
      changeFrequency: "monthly" as const,
      priority: 0.3,
    })),
  ];
}
