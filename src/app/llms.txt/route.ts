import {
  getBrandsWithProducts,
  listCatalogueDigest,
  getCmsPageLinks,
} from "@/lib/catalog";
import { formatMoney } from "@/lib/money";
import { richTextToPlain } from "@/lib/rich-text";
import { getSettings } from "@/lib/settings";
import { absoluteUrl, getSeoSettings, siteUrl, storeFaqs } from "@/lib/seo";

/**
 * /llms.txt -- the shop, in plain text, for something that reads rather than
 * crawls.
 *
 * The convention is a single Markdown file at the root that states what a
 * site is and links to the pages worth reading. It exists because an
 * assistant asked "does this shop print mugs, and what is the minimum order"
 * has to either fetch and parse a dozen HTML pages or read one file that
 * already says so. This is that file, generated from the catalogue: there is
 * no copy to keep in step, and a product published this morning is in it.
 *
 * Unit prices and minimum quantities are included because they are the
 * questions actually asked. They are a snapshot, and the file says so -- an
 * assistant quoting a price from here is quoting one the shop published.
 *
 * It is withdrawn entirely when the shop has turned AI crawlers off at
 * /admin/settings: serving a file written for assistants while telling them
 * to go away would be talking out of both sides of the mouth.
 */
export async function GET(): Promise<Response> {
  const [settings, seo] = await Promise.all([getSettings(), getSeoSettings()]);

  if (!seo.allowAiCrawlers) {
    return new Response("Not found\n", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  const [products, pages, brands] = await Promise.all([
    listCatalogueDigest(),
    getCmsPageLinks(),
    getBrandsWithProducts(),
  ]);

  const money = (minor: number) =>
    formatMoney(minor, settings.currency, settings.locale);
  const price = (product: { minPriceMinor: number; maxPriceMinor: number }) =>
    product.minPriceMinor === product.maxPriceMinor
      ? money(product.minPriceMinor)
      : `${money(product.minPriceMinor)}-${money(product.maxPriceMinor)}`;

  // "Pakistan", not "PK": this file is read as prose.
  let country = settings.country;
  try {
    country =
      new Intl.DisplayNames([settings.locale || "en"], { type: "region" }).of(
        settings.country,
      ) ?? country;
  } catch {
    // Not a region code Intl knows: say it as it was typed.
  }

  const lines: string[] = [];

  lines.push(`# ${settings.name}`);
  lines.push("");
  if (settings.tagline) {
    lines.push(`> ${settings.tagline}`);
    lines.push("");
  }

  lines.push(
    `${settings.name} is an online print shop. Customers choose a product, upload their own artwork, see it on the product, and order without an account; payment is cash on delivery. Prices are per piece, in ${settings.currency}, and most products have a minimum order quantity. Orders ship within ${country || "the shop's own country"}.`,
  );
  lines.push("");

  lines.push("## How ordering works");
  lines.push("");
  for (const faq of storeFaqs(settings, seo)) {
    lines.push(`- **${faq.q}** ${faq.a}`);
  }
  lines.push("");

  lines.push("## Key pages");
  lines.push("");
  lines.push(`- [All products](${absoluteUrl("/products")}): the full catalogue, searchable.`);
  lines.push(`- [Offers](${absoluteUrl("/sale")}): everything currently reduced.`);
  lines.push(
    `- [Order lookup](${absoluteUrl("/order/lookup")}): check an existing order by its number.`,
  );
  for (const page of pages) {
    lines.push(`- [${page.title}](${absoluteUrl(`/p/${page.slug}`)})`);
  }
  lines.push("");

  // Only brands with something published: a link to an empty grid is worse
  // than no link, and it is the same rule the sitemap applies.
  if (brands.length > 0) {
    lines.push("## Brands");
    lines.push("");
    for (const brand of brands) {
      lines.push(
        `- [${brand.name}](${absoluteUrl(`/brand/${brand.slug}`)}): ${brand.productCount} ${brand.productCount === 1 ? "product" : "products"}.`,
      );
    }
    lines.push("");
  }

  lines.push("## Products");
  lines.push("");
  lines.push(
    `${products.length} published ${products.length === 1 ? "product" : "products"}. Prices are for one piece and, with the minimum quantities, are a snapshot of the moment this file was generated; the linked page is always current.`,
  );
  lines.push("");

  let heading: string | null = null;
  for (const product of products) {
    const group = product.categoryName ?? "Uncategorised";
    if (group !== heading) {
      if (heading !== null) lines.push("");
      heading = group;
      lines.push(`### ${group}`);
      lines.push("");
    }
    // The brand goes in the line rather than becoming a second set of
    // headings: "does this shop stock X" is answered by the name appearing
    // beside the product, and grouping twice would list the catalogue twice.
    const parts = [
      `[${product.name}](${absoluteUrl(`/products/${product.slug}`)})`,
      ...(product.brandName ? [product.brandName] : []),
      `${price(product)} each`,
      // "In stock" is the wrong word for something that does not exist until
      // it is ordered.
      product.madeToOrder
        ? "printed to order"
        : product.inStock
          ? "in stock"
          : "sold out",
      ...(product.minOrderQty > 1
        ? [`minimum order ${product.minOrderQty}`]
        : []),
    ];
    lines.push(
      `- ${parts.join(" — ")}${product.shortDesc ? `. ${richTextToPlain(product.shortDesc)}` : ""}`,
    );
  }
  lines.push("");

  if (settings.supportEmail || settings.phone) {
    lines.push("## Contact");
    lines.push("");
    if (settings.supportEmail) lines.push(`- Email: ${settings.supportEmail}`);
    if (settings.phone) lines.push(`- Phone: ${settings.phone}`);
    lines.push("");
  }

  lines.push(`Site: ${siteUrl()}`);
  lines.push("");

  return new Response(lines.join("\n"), {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      // Short enough that a price change is visible the same day, long enough
      // that a popular assistant is not refetching the catalogue every minute.
      "cache-control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
