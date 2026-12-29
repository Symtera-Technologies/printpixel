import type { MetadataRoute } from "next";
import { AI_CRAWLERS, getSeoSettings, siteUrl } from "@/lib/seo";

/**
 * /admin is disallowed so crawlers do not waste requests on a login wall, and
 * so admin URLs stay out of search results. The cart, checkout and receipt
 * routes are disallowed for the same reason: they are per-visitor pages with
 * nothing to index, and a receipt holds a name, an address and a phone number.
 *
 * /media/artwork/ holds the previews of what customers uploaded to be printed.
 * Nothing public links to them, and they are somebody's logo or photograph,
 * not the shop's content.
 *
 * This is politeness, not security. The real protection is requireAdmin() in
 * the data-access layer, the signed receipt cookie for an order, and the
 * `noindex` those pages carry whether or not a crawler reads this file.
 *
 * Note what is *not* disallowed: the filtered and sorted catalogue URLs. They
 * carry `noindex, follow` in their own head instead, because a URL blocked
 * here is a URL whose noindex can never be read -- the one way to end up with
 * a page that is both uncrawlable and indexed.
 *
 * The AI crawlers are named separately from `*` because allowing them is a
 * business decision rather than a technical one, and these are the agents
 * that honour being told. The switch is at /admin/settings.
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const seo = await getSeoSettings();
  const base = siteUrl();

  const privatePaths = [
    "/admin",
    "/admin/",
    "/cart",
    "/checkout",
    "/order/",
    "/media/artwork/",
  ];

  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: privatePaths,
      },
      ...AI_CRAWLERS.map((userAgent) =>
        seo.allowAiCrawlers
          ? { userAgent, allow: "/", disallow: privatePaths }
          : { userAgent, disallow: "/" },
      ),
    ],
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}
