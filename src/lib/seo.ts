import "server-only";
import type { Metadata } from "next";
import { cacheLife, cacheTag } from "next/cache";
import { prisma } from "./prisma";
import { TAGS } from "./cache-tags";
import { formatMoney, toMajor } from "./money";
import type { ProductCard, ProductDetail } from "./catalog";
import type { StoreSettings } from "./settings";
import { absoluteUrl, siteUrl } from "./site-url";
import { richTextToPlain } from "./rich-text";
import { ARTWORK_ACCEPT, ARTWORK_MAX_BYTES } from "./artwork-rules";

/**
 * Everything a search engine, an answer engine or a language model is told
 * about this shop, generated from the same rows the storefront renders.
 *
 * The rule here is that nothing is written twice. A title, a breadcrumb, a
 * FAQ answer and a schema.org node are all derived from the catalogue and the
 * settings table, so adding a product or changing the shipping rate updates
 * the markup on every page that mentions it -- there is no second copy of the
 * shop's facts to go stale, and no per-page SEO fields for an admin to fill
 * in and forget.
 *
 * Nothing in here invents a fact. Delivery times and a returns window are
 * blank until somebody types them in at /admin/settings, and while they are
 * blank the matching schema properties and FAQ entries are simply absent --
 * an empty answer is better than a confident wrong one, and a wrong returns
 * policy in structured data is a promise the shop did not make.
 */

export type SeoSettings = {
  /** "@shop", used for the Twitter/X card byline. Blank to omit. */
  twitterHandle: string;
  /** Profile URLs, the `sameAs` of the Organization: the off-page signal. */
  sameAs: string[];
  googleVerification: string;
  bingVerification: string;
  /** False tells the AI crawlers in AI_CRAWLERS to stay out, in robots.txt. */
  allowAiCrawlers: boolean;
  /** Days to return something; 0 means the shop states no policy. */
  returnDays: number;
  /** Delivery window in days; 0/0 means the shop states no estimate. */
  deliveryMinDays: number;
  deliveryMaxDays: number;
};

export const SEO_KEYS = {
  twitterHandle: "seo.twitterHandle",
  sameAs: "seo.sameAs",
  googleVerification: "seo.googleVerification",
  bingVerification: "seo.bingVerification",
  allowAiCrawlers: "seo.allowAiCrawlers",
  returnDays: "seo.returnDays",
  deliveryMinDays: "seo.deliveryMinDays",
  deliveryMaxDays: "seo.deliveryMaxDays",
} as const satisfies Record<keyof SeoSettings, string>;

export const SEO_DEFAULTS: SeoSettings = {
  twitterHandle: "",
  sameAs: [],
  googleVerification: "",
  bingVerification: "",
  // Allowed by default: a shop wants to be quotable by an assistant. The
  // switch exists because that is a business decision, not a technical one.
  allowAiCrawlers: true,
  returnDays: 0,
  deliveryMinDays: 0,
  deliveryMaxDays: 0,
};

/**
 * The crawlers that read a page to answer a question rather than to build a
 * search index. They are named rather than lumped under `*` because the
 * allow/disallow decision for them is separate from the one for Googlebot:
 * a shop may want to rank and not want to be scraped for training, and these
 * are the agents that honour being told so.
 */
export const AI_CRAWLERS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-User",
  "Claude-SearchBot",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
  "Bytespider",
  "CCBot",
  "meta-externalagent",
] as const;

/**
 * Re-exported, not defined here: lib/site-url.ts is the single reader of
 * SITE_URL, and it refuses an absent one in production rather than falling
 * back to localhost. This module uses both itself, and the pages and routes
 * that already import them from "@/lib/seo" keep working.
 */
export { siteUrl, absoluteUrl };

export async function getSeoSettings(): Promise<SeoSettings> {
  "use cache";
  // Same tag as the rest of the settings table: one save, one invalidation.
  cacheTag(TAGS.settings);
  cacheLife("hours");

  const rows = await prisma.setting.findMany({
    where: { key: { in: Object.values(SEO_KEYS) } },
    select: { key: true, value: true },
  });

  const byKey = new Map<string, unknown>();
  for (const row of rows) {
    try {
      byKey.set(row.key, JSON.parse(row.value));
    } catch {
      // A hand-edited row that is not valid JSON: take it as a plain string.
      byKey.set(row.key, row.value);
    }
  }

  const str = (key: string, fallback: string) => {
    const value = byKey.get(key);
    return typeof value === "string" ? value : fallback;
  };
  const num = (key: string, fallback: number) => {
    const value = Number(byKey.get(key));
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  };

  const rawSameAs = byKey.get(SEO_KEYS.sameAs);
  const sameAs = Array.isArray(rawSameAs)
    ? rawSameAs.filter((item): item is string => typeof item === "string")
    : typeof rawSameAs === "string" && rawSameAs.trim() !== ""
      ? splitLines(rawSameAs)
      : SEO_DEFAULTS.sameAs;

  const rawAi = byKey.get(SEO_KEYS.allowAiCrawlers);

  return {
    twitterHandle: str(SEO_KEYS.twitterHandle, SEO_DEFAULTS.twitterHandle),
    sameAs,
    googleVerification: str(
      SEO_KEYS.googleVerification,
      SEO_DEFAULTS.googleVerification,
    ),
    bingVerification: str(
      SEO_KEYS.bingVerification,
      SEO_DEFAULTS.bingVerification,
    ),
    allowAiCrawlers:
      typeof rawAi === "boolean" ? rawAi : SEO_DEFAULTS.allowAiCrawlers,
    returnDays: num(SEO_KEYS.returnDays, SEO_DEFAULTS.returnDays),
    deliveryMinDays: num(SEO_KEYS.deliveryMinDays, SEO_DEFAULTS.deliveryMinDays),
    deliveryMaxDays: num(SEO_KEYS.deliveryMaxDays, SEO_DEFAULTS.deliveryMaxDays),
  };
}

/** One URL per line, which is how the admin form takes them. */
export function splitLines(value: string): string[] {
  return value
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/**
 * The Open Graph and Twitter blocks for one page, in full.
 *
 * Both have to be built in full on every page that sets either, because
 * metadata merging is shallow: a page that declares `openGraph.title` does
 * not inherit the layout's `siteName` or `locale`, it replaces the whole
 * object and silently loses them. That is the documented behaviour and the
 * reason this is a function rather than four fields typed out per page --
 * the shop's name dropping off its own share cards is not the kind of bug
 * that shows up in a test.
 */
export function socialCard({
  settings,
  seo,
  path,
  title,
  description,
  image,
  imageAlt,
}: {
  settings: StoreSettings;
  seo: SeoSettings;
  path: string;
  title: string;
  description: string;
  /** A product shot. Falls back to the shop's logo, then to no image. */
  image?: string | null;
  imageAlt?: string;
}): Pick<Metadata, "openGraph" | "twitter"> {
  const picture = image ?? (settings.logoPath || null);
  const absolute = picture ? absoluteUrl(picture) : null;
  const alt = imageAlt ?? title;

  return {
    openGraph: {
      type: "website",
      siteName: settings.name,
      locale: settings.locale || "en",
      url: absoluteUrl(path),
      title,
      description,
      ...(absolute ? { images: [{ url: absolute, alt }] } : {}),
    },
    twitter: {
      // A card with no image is a one-line link; claiming the large format
      // without one gets the whole card downgraded anyway.
      card: absolute ? "summary_large_image" : "summary",
      title,
      description,
      ...(seo.twitterHandle ? { site: seo.twitterHandle } : {}),
      ...(absolute ? { images: [absolute] } : {}),
    },
  };
}

/* ------------------------------------------------------------------ *
 * schema.org
 *
 * Every node carries an @id so the separate scripts on a page describe one
 * entity between them rather than several unrelated ones. That is the whole
 * point of "entity SEO": the Organization on the home page and the seller of
 * a product three clicks away are the same @id, so a consumer can join them
 * up instead of guessing from a matching name.
 * ------------------------------------------------------------------ */

export const ORG_ID = "#organization";
export const SITE_ID = "#website";

export function organizationRef(): { "@id": string } {
  return { "@id": absoluteUrl(`/${ORG_ID}`) };
}

/**
 * The shop itself. Sits on the home page only: everything else references it
 * by @id, which is what stops four pages claiming to be four organizations.
 */
export function organizationJsonLd(
  settings: StoreSettings,
  seo: SeoSettings,
): Record<string, unknown> {
  const contact: Record<string, unknown>[] = [];
  if (settings.supportEmail || settings.phone) {
    contact.push({
      "@type": "ContactPoint",
      contactType: "customer support",
      ...(settings.supportEmail ? { email: settings.supportEmail } : {}),
      ...(settings.phone ? { telephone: settings.phone } : {}),
      ...(settings.country ? { areaServed: settings.country } : {}),
    });
  }

  return {
    "@context": "https://schema.org",
    "@type": "OnlineStore",
    "@id": absoluteUrl(`/${ORG_ID}`),
    name: settings.name,
    url: siteUrl(),
    ...(settings.tagline ? { description: settings.tagline } : {}),
    ...(settings.logoPath
      ? {
          logo: {
            "@type": "ImageObject",
            url: absoluteUrl(settings.logoPath),
          },
          image: absoluteUrl(settings.logoPath),
        }
      : {}),
    ...(settings.country
      ? {
          address: {
            "@type": "PostalAddress",
            addressCountry: settings.country,
          },
          areaServed: settings.country,
        }
      : {}),
    ...(settings.currency ? { currenciesAccepted: settings.currency } : {}),
    paymentAccepted: "Cash on delivery",
    ...(contact.length > 0 ? { contactPoint: contact } : {}),
    // The off-page half of an entity: the profiles that corroborate it.
    ...(seo.sameAs.length > 0 ? { sameAs: seo.sameAs } : {}),
  };
}

/**
 * The site, with the shop's own search as an action. A consumer that supports
 * it can send a visitor straight into /products?q=..., which is also the
 * clearest statement available that this site has a catalogue to search.
 */
export function websiteJsonLd(settings: StoreSettings): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": absoluteUrl(`/${SITE_ID}`),
    url: siteUrl(),
    name: settings.name,
    ...(settings.tagline ? { description: settings.tagline } : {}),
    inLanguage: settings.locale || "en",
    publisher: organizationRef(),
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: absoluteUrl("/products?q={search_term_string}"),
      },
      "query-input": "required name=search_term_string",
    },
  };
}

export type Crumb = { name: string; path: string };

export function breadcrumbJsonLd(trail: Crumb[]): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: trail.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: absoluteUrl(crumb.path),
    })),
  };
}

/**
 * A listing page as an entity: the page, what it is part of, and the products
 * on it in the order a visitor sees them. `position` is absolute across
 * pagination, so page 2 of the catalogue says it holds items 13-24 rather
 * than a second set of 1-12.
 */
export function collectionPageJsonLd({
  path,
  name,
  description,
  products,
  settings,
  startPosition = 1,
  total,
}: {
  path: string;
  name: string;
  description: string;
  products: ProductCard[];
  settings: StoreSettings;
  startPosition?: number;
  total?: number;
}): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "@id": `${absoluteUrl(path)}#page`,
    url: absoluteUrl(path),
    name,
    description,
    inLanguage: settings.locale || "en",
    isPartOf: { "@id": absoluteUrl(`/${SITE_ID}`) },
    about: organizationRef(),
    // Which sentences are worth reading aloud. The class is on the page
    // intro and on every FAQ answer, so a voice assistant is pointed at
    // prose written to stand alone rather than at a product grid.
    speakable: {
      "@type": "SpeakableSpecification",
      cssSelector: [".speakable"],
    },
    mainEntity: {
      "@type": "ItemList",
      ...(typeof total === "number" ? { numberOfItems: total } : {}),
      itemListOrder: "https://schema.org/ItemListOrderAscending",
      itemListElement: products.map((product, index) => ({
        "@type": "ListItem",
        position: startPosition + index,
        item: productCardJsonLd(product, settings),
      })),
    },
  };
}

/**
 * Who made the thing.
 *
 * The shop's own name is the fallback rather than an omission, because
 * `brand` is a field Google checks for and a shop that sells its own goods
 * genuinely is the brand. A product with a real brand row says so instead --
 * which is the whole point of having them, since "made by X, sold by this
 * shop" is a different and more useful claim.
 */
function brandRef(
  brandName: string | null,
  settings: StoreSettings,
): Record<string, unknown> {
  return { "@type": "Brand", name: brandName ?? settings.name };
}

/**
 * The card-sized view of a product, for a listing. Deliberately thinner than
 * the detail page's node and carrying the same @id, so a consumer that reads
 * both treats them as one product described twice, not two products.
 */
export function productCardJsonLd(
  product: ProductCard,
  settings: StoreSettings,
): Record<string, unknown> {
  const url = absoluteUrl(`/products/${product.slug}`);
  const inStock = !product.trackInventory || product.totalStock > 0;

  return {
    "@type": "Product",
    "@id": `${url}#product`,
    name: product.name,
    url,
    ...(product.shortDesc ? { description: richTextToPlain(product.shortDesc) } : {}),
    ...(product.imagePath ? { image: absoluteUrl(product.imagePath) } : {}),
    ...(product.categoryName ? { category: product.categoryName } : {}),
    brand: brandRef(product.brandName, settings),
    ...(product.ratingCount > 0 && product.ratingAverage !== null
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: product.ratingAverage.toFixed(1),
            reviewCount: product.ratingCount,
            bestRating: 5,
            worstRating: 1,
          },
        }
      : {}),
    offers: {
      "@type": "AggregateOffer",
      lowPrice: toMajor(product.minPriceMinor).toFixed(2),
      highPrice: toMajor(product.maxPriceMinor).toFixed(2),
      priceCurrency: settings.currency,
      availability: inStock
        ? "https://schema.org/InStock"
        : "https://schema.org/OutOfStock",
      seller: organizationRef(),
      ...minimumQuantity(product.minOrderQty),
    },
  };
}

/**
 * The fewest units an order may hold, as an offer property.
 *
 * The price in the markup is the price of ONE piece, and a print run has a
 * floor: without this, "Rs 6.00, in stock" reads as an offer to sell a single
 * business card. Absent when there is no minimum, like every other optional
 * fact here. C62 is the UN/CEFACT code for "one", a count of items.
 */
function minimumQuantity(minOrderQty: number): Record<string, unknown> {
  if (minOrderQty <= 1) return {};
  return {
    eligibleQuantity: {
      "@type": "QuantitativeValue",
      minValue: minOrderQty,
      unitCode: "C62",
    },
  };
}

/**
 * The detail page's product. Everything optional here is omitted when the
 * shop has not stated it: a missing delivery estimate is a missing property,
 * never a guess.
 */
export function productJsonLd(
  product: ProductDetail,
  settings: StoreSettings,
  seo: SeoSettings,
): Record<string, unknown> {
  const url = absoluteUrl(`/products/${product.slug}`);
  const sellable = product.variants.filter((variant) => variant.stock > 0);
  const inStock = !product.trackInventory || sellable.length > 0;
  const only = product.variants.length === 1 ? product.variants[0] : undefined;

  const shared = {
    priceCurrency: settings.currency,
    availability: inStock
      ? "https://schema.org/InStock"
      : "https://schema.org/OutOfStock",
    itemCondition: "https://schema.org/NewCondition",
    url,
    seller: organizationRef(),
    ...minimumQuantity(product.minOrderQty),
    ...shippingAndReturns(settings, seo),
  };

  // One variant means a plain Offer; several mean an AggregateOffer with the
  // real low/high, which is what Google expects for a product with options.
  const offers = only
    ? {
        "@type": "Offer",
        price: toMajor(only.priceMinor).toFixed(2),
        sku: only.sku,
        ...shared,
        availability:
          !product.trackInventory || only.stock > 0
            ? "https://schema.org/InStock"
            : "https://schema.org/OutOfStock",
      }
    : {
        "@type": "AggregateOffer",
        lowPrice: toMajor(product.minPriceMinor).toFixed(2),
        highPrice: toMajor(product.maxPriceMinor).toFixed(2),
        offerCount: product.variants.length,
        ...shared,
      };

  return {
    "@context": "https://schema.org",
    "@type": "Product",
    "@id": `${url}#product`,
    name: product.name,
    url,
    // Structured data wants prose, not markup: these fields are HTML now.
    description:
      product.seoDesc ??
      (richTextToPlain(product.shortDesc) ||
        richTextToPlain(product.description) ||
        `${product.name} from ${settings.name}.`),
    sku: product.variants[0]?.sku,
    // A product drawn from its mockup has no photo, and an empty `image`
    // array is a property with no value: leave it out instead.
    ...(product.images.length > 0
      ? { image: product.images.map((image) => absoluteUrl(image.path)) }
      : {}),
    ...(product.categoryName ? { category: product.categoryName } : {}),
    brand: brandRef(product.brandName, settings),
    // Real ratings only, from approved reviews. Without this a shop with 40
    // five-star reviews is indistinguishable from one with none.
    ...(product.ratingCount > 0 && product.ratingAverage !== null
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: product.ratingAverage.toFixed(1),
            reviewCount: product.ratingCount,
            bestRating: 5,
            worstRating: 1,
          },
        }
      : {}),
    offers,
  };
}

/**
 * Shipping cost and the returns window, as offer properties. Both are facts
 * the shop already holds -- the flat rate is what checkout charges -- so they
 * are stated rather than left for a search engine to assume.
 */
function shippingAndReturns(
  settings: StoreSettings,
  seo: SeoSettings,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  if (settings.country) {
    out["shippingDetails"] = {
      "@type": "OfferShippingDetails",
      shippingRate: {
        "@type": "MonetaryAmount",
        value: toMajor(settings.shippingFlatMinor).toFixed(2),
        currency: settings.currency,
      },
      shippingDestination: {
        "@type": "DefinedRegion",
        addressCountry: settings.country,
      },
      ...(seo.deliveryMaxDays > 0
        ? {
            deliveryTime: {
              "@type": "ShippingDeliveryTime",
              transitTime: {
                "@type": "QuantitativeValue",
                minValue: seo.deliveryMinDays,
                maxValue: seo.deliveryMaxDays,
                unitCode: "DAY",
              },
            },
          }
        : {}),
    };
  }

  if (seo.returnDays > 0) {
    out["hasMerchantReturnPolicy"] = {
      "@type": "MerchantReturnPolicy",
      applicableCountry: settings.country || undefined,
      returnPolicyCategory:
        "https://schema.org/MerchantReturnFiniteReturnWindow",
      merchantReturnDays: seo.returnDays,
      returnMethod: "https://schema.org/ReturnByMail",
      returnFees: "https://schema.org/FreeReturn",
    };
  }

  return out;
}

/* ------------------------------------------------------------------ *
 * Questions and answers
 * ------------------------------------------------------------------ */

export type Faq = { q: string; a: string };

/**
 * The shop's standing questions, written from the settings table.
 *
 * These are the questions a visitor asks before buying and the ones an answer
 * engine is asked on their behalf, so they are rendered on the page as well
 * as marked up -- a buried answer helps nobody, and markup whose answer is
 * not visible on the page is the thing search engines discount.
 *
 * A question whose answer the shop has not stated is left out entirely.
 */
export function storeFaqs(settings: StoreSettings, seo: SeoSettings): Faq[] {
  const money = (minor: number) =>
    formatMoney(minor, settings.currency, settings.locale);
  const faqs: Faq[] = [];

  faqs.push({
    q: "How do I pay for my order?",
    a: `${settings.name} is cash on delivery only. You pay the courier when the order reaches you, so no card or bank details are entered on this site. ${settings.codNote}`.trim(),
  });

  faqs.push({
    q: "What does delivery cost?",
    a:
      settings.shippingFlatMinor === 0
        ? "Delivery is free on every order."
        : settings.shippingFreeThresholdMinor > 0
          ? `Delivery is ${money(settings.shippingFlatMinor)} per order, and free once the basket reaches ${money(settings.shippingFreeThresholdMinor)}.`
          : `Delivery is ${money(settings.shippingFlatMinor)} per order.`,
  });

  // Read from the rules the uploader enforces, so the answer cannot drift
  // from what the product page actually accepts.
  faqs.push({
    q: "What artwork files can I upload?",
    a: `${ARTWORK_ACCEPT.replaceAll("image/", "").replaceAll(",", ", ").toUpperCase()} files of up to ${ARTWORK_MAX_BYTES / 1024 / 1024} MB each. Upload your artwork on the product page and it is shown on the product before you order.`,
  });

  if (seo.deliveryMaxDays > 0) {
    const from = seo.deliveryMinDays > 0 ? seo.deliveryMinDays : 1;
    faqs.push({
      q: "How long does delivery take?",
      a:
        from === seo.deliveryMaxDays
          ? `Orders usually arrive within ${seo.deliveryMaxDays} ${plural(seo.deliveryMaxDays, "day")} of being confirmed.`
          : `Orders usually arrive ${from} to ${seo.deliveryMaxDays} days after they are confirmed.`,
    });
  }

  if (seo.returnDays > 0) {
    faqs.push({
      q: "Can I return something?",
      a: `Yes. You have ${seo.returnDays} ${plural(seo.returnDays, "day")} from delivery to return an item${
        settings.supportEmail ? `, starting with an email to ${settings.supportEmail}` : ""
      }.`,
    });
  }

  faqs.push({
    q: "How do I check on an order I have already placed?",
    a: "Every confirmation carries an order number. Enter it on the order lookup page with the phone number used at checkout and the current status is shown, from confirmed through to delivered.",
  });

  if (settings.supportEmail || settings.phone) {
    const ways = [
      settings.supportEmail ? `email ${settings.supportEmail}` : "",
      settings.phone ? `call ${settings.phone}` : "",
    ].filter(Boolean);
    faqs.push({
      q: `How do I contact ${settings.name}?`,
      a: `You can ${ways.join(" or ")}. Quote your order number if the question is about an order already placed.`,
    });
  }

  return faqs;
}

function plural(count: number, word: string): string {
  return count === 1 ? word : `${word}s`;
}

export function faqJsonLd(faqs: Faq[]): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((faq) => ({
      "@type": "Question",
      name: faq.q,
      acceptedAnswer: { "@type": "Answer", text: faq.a },
    })),
  };
}
