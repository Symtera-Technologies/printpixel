import { Suspense, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import {
  getProductBySlug,
  getProductReviews,
  getRelatedProducts,
  type ProductDetail,
} from "@/lib/catalog";
import { getSettings, type StoreSettings } from "@/lib/settings";
import { getOrderLimits, lineCeiling } from "@/lib/limits";
import { getMockup } from "@/lib/mockups";
import { formatMoney } from "@/lib/money";
import {
  getSeoSettings,
  productJsonLd,
  socialCard,
  storeFaqs,
  type Crumb,
} from "@/lib/seo";
import { Breadcrumbs } from "@/components/store/breadcrumbs";
import { Customizer } from "@/components/store/customizer/customizer";
import { FaqSection } from "@/components/store/faq";
import { JsonLd } from "@/components/store/json-ld";
import { MockupView } from "@/components/store/mockup-view";
import { RatingSummary, Stars } from "@/components/store/stars";
import { ProductGrid } from "@/components/store/product-card";
import { ProductGridSkeleton } from "@/components/store/skeleton";
import {
  VariantPicker,
  resolveVariant,
} from "@/components/store/variant-picker";
import { AddToCartForm } from "@/components/store/add-to-cart";
import { BulkPrices } from "@/components/store/bulk-prices";
import { SelectTabLink, Tabs } from "@/components/store/tabs";
import { descriptionToHtml, richTextToPlain } from "@/lib/rich-text";

type Props = PageProps<"/products/[slug]">;

/** The two columns at the top of the page: the product, and what you do about it. */
const COLUMNS =
  "lg:grid lg:grid-cols-[minmax(0,11fr)_minmax(0,9fr)] lg:gap-x-12 xl:gap-x-16";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const product = await getProductBySlug(slug);
  if (!product) return { title: "Product not found" };

  const [settings, seo] = await Promise.all([getSettings(), getSeoSettings()]);
  // shortDesc is HTML now, so it is flattened to words before it becomes a
  // meta tag -- a <table> in a description element is worse than no
  // description, and search engines show it verbatim.
  const description =
    product.seoDesc ??
    (richTextToPlain(product.shortDesc).slice(0, 300) ||
      `${product.name} from ${settings.name}.`);

  const title = product.seoTitle ?? `${product.name} — ${settings.name}`;

  return {
    title,
    description,
    // Variant selection is a query param on the same product, so every variant
    // URL points search engines back at one canonical page.
    alternates: { canonical: `/products/${product.slug}` },
    ...socialCard({
      settings,
      seo,
      path: `/products/${product.slug}`,
      // The product's own name on a share card, not the page title: nobody
      // needs the shop's name twice in a preview that already shows it.
      title: product.seoTitle ?? product.name,
      description,
      image: product.images[0]?.path ?? null,
      imageAlt: product.images[0]?.alt ?? product.name,
    }),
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
export default function ProductPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<ProductSkeleton />}>
      <ProductBody params={params} searchParams={searchParams} />
    </Suspense>
  );
}

/** The same two columns the page lands in, so nothing moves when it does. */
function ProductSkeleton() {
  const block = "bg-surface motion-safe:animate-pulse";
  return (
    <div className={COLUMNS} aria-busy="true" aria-label="Loading product">
      <div className={`m-4 aspect-square ${block}`} />
      <div className="mt-8 space-y-5 lg:mt-0">
        <div className={`h-14 w-2/3 ${block}`} />
        <div className={`h-6 w-1/2 ${block}`} />
        <div className={`h-10 w-1/3 ${block}`} />
        <div className={`h-40 ${block}`} />
      </div>
    </div>
  );
}

async function ProductBody({ params, searchParams }: Props) {
  const { slug } = await params;
  const product = await getProductBySlug(slug);
  if (!product) notFound();

  const [settings, seo] = await Promise.all([getSettings(), getSeoSettings()]);
  // A made-to-order product has no stock to be out of, whatever its rollup says.
  const soldOut = product.trackInventory && product.totalStock <= 0;

  // Printed to order: a drawing to put artwork on, and somewhere on it to
  // print. An area on a side the mockup does not have counts for nothing --
  // the customiser could never offer it, and the cart would then demand it.
  const mockup = getMockup(product.mockup);
  const customisable =
    mockup !== null &&
    product.printAreas.some((area) =>
      mockup.sides.some((side) => side.key === area.side),
    );

  // Sanitised on save and on import, and sanitised again here. The cost is a
  // string pass; the alternative is trusting that every writer before this
  // one did its job, including a row somebody edited in the database.
  const shortDescHtml = descriptionToHtml(product.shortDesc);
  const descriptionHtml = descriptionToHtml(product.description);

  // Home / All products / Category / This product -- the category is skipped
  // for a product that has none rather than rendering an empty step.
  const trail: Crumb[] = [
    { name: "Home", path: "/" },
    { name: "All products", path: "/products" },
    ...(product.categorySlug && product.categoryName
      ? [{ name: product.categoryName, path: `/category/${product.categorySlug}` }]
      : []),
    { name: product.name, path: `/products/${product.slug}` },
  ];

  // Rendered here and handed to whichever layout follows: the customiser is
  // a client component, and the name and description have no business being
  // shipped to the browser twice to sit inside it. Keyed because a server
  // element handed to a client component is checked as if it sat in a list.
  const header = (
    <header key="header" className="space-y-4">
      {/* Above the name, as a link: a shopper who likes this maker gets
          the rest of them in one click, which is the main thing a brand
          is for on a shop. */}
      {product.brandSlug && product.brandName ? (
        <Link
          href={`/brand/${product.brandSlug}`}
          className="inline-block text-ink-soft underline-offset-4 hover:text-ink hover:underline"
        >
          {product.brandName}
        </Link>
      ) : null}
      {/*
       * Paper-white on its three ink plates, like every heading on the
       * site -- unless the product has been given a colour of its own. That
       * value is a hex literal enforced by ProductDetailsSchema; nothing
       * else can reach this style attribute.
       */}
      <h1
        className="reg text-[clamp(2.75rem,5.4vw,4.5rem)] text-ink"
        style={product.headlineColor ? { color: product.headlineColor } : undefined}
      >
        {product.name}
      </h1>
      {/*
       * Every category it belongs to, not just the one in the
       * breadcrumb. A sticker that is both "Labels" and "Marketing" is
       * found by people browsing either, and the breadcrumb can only
       * name one of them -- so the others would otherwise be a route
       * into this page that the page itself never admitted to.
       *
       * Only shown when there is more than one: a single chip would
       * just repeat the breadcrumb directly above it.
       */}
      {product.categories.length > 1 ? (
        <nav aria-label="Categories" className="flex flex-wrap gap-2">
          {product.categories.map((category) => (
            <Link
              key={category.slug}
              href={`/category/${category.slug}`}
              className="inline-flex min-h-11 items-center px-3 text-sm text-ink-soft inset-ring-1 inset-ring-border-subtle hover:text-ink hover:inset-ring-ink"
            >
              {category.name}
            </Link>
          ))}
        </nav>
      ) : null}
      {shortDescHtml ? (
        <div
          className="store-prose max-w-[60ch] text-[1.0625rem] text-ink-soft"
          // Sanitised HTML from lib/rich-text; see descriptionToHtml.
          dangerouslySetInnerHTML={{ __html: shortDescHtml }}
        />
      ) : null}
      {product.ratingCount > 0 ? (
        <SelectTabLink
          tab="reviews"
          targetId="product-tabs"
          className="inline-flex min-h-11 w-fit items-center gap-2 text-sm text-ink-soft hover:text-ink"
        >
          <RatingSummary
            average={product.ratingAverage}
            count={product.ratingCount}
            size="md"
          />
          <span className="underline decoration-border-subtle underline-offset-2">
            Read reviews
          </span>
        </SelectTabLink>
      ) : null}
    </header>
  );

  return (
    <div className="space-y-20 sm:space-y-28">
      <div className="space-y-8">
        {/* First script on the page, and the one the page is about. */}
        <JsonLd data={productJsonLd(product, settings, seo)} />

        <Breadcrumbs trail={trail} />

        {customisable ? (
          <CustomisePanel
            product={product}
            settings={settings}
            searchParams={searchParams}
            header={header}
          />
        ) : (
          <div className={COLUMNS}>
            <Gallery product={product} soldOut={soldOut} />
            <div className="mt-8 space-y-8 lg:mt-0">
              {header}
              <BuyPanel
                product={product}
                settings={settings}
                searchParams={searchParams}
              />
            </div>
          </div>
        )}
      </div>

      {/* The customiser fills the place a gallery would have, so a printed
          product's photographs get a band of their own below it. */}
      {customisable && product.images.length > 0 ? (
        <section aria-labelledby="photos-heading" className="space-y-6">
          <h2 id="photos-heading" className="text-4xl text-ink sm:text-5xl">
            Photos
          </h2>
          <div className="max-w-2xl">
            <Gallery product={product} soldOut={false} />
          </div>
        </section>
      ) : null}

      {/*
       * Below the gallery and across the full width, which is where a
       * specification table actually fits. In the right-hand column it had
       * half the page and the tables wrapped to nothing.
       *
       * Reviews are a tab only when there are some: an empty "Reviews" tab
       * says the product has been reviewed and found nothing to say.
       */}
      <div id="product-tabs" className="scroll-mt-24 empty:hidden">
        <Tabs
          tabs={[
            ...(descriptionHtml
              ? [
                  {
                    id: "description",
                    label: "Description",
                    content: (
                      <div
                        className="store-prose max-w-3xl"
                        // Sanitised HTML from lib/rich-text.
                        dangerouslySetInnerHTML={{ __html: descriptionHtml }}
                      />
                    ),
                  },
                ]
              : []),
            ...(product.ratingCount > 0
              ? [
                  {
                    id: "reviews",
                    label: `Reviews (${product.ratingCount})`,
                    content: (
                      <Suspense fallback={null}>
                        <Reviews
                          productId={product.id}
                          average={product.ratingAverage}
                          count={product.ratingCount}
                        />
                      </Suspense>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </div>

      <Suspense fallback={<ProductGridSkeleton count={4} />}>
        <Related
          categorySlug={product.categorySlug}
          excludeId={product.id}
          currency={settings.currency}
          locale={settings.locale}
        />
      </Suspense>

      {/*
       * The questions that stop somebody adding to a basket -- what delivery
       * costs, when it arrives, how to pay -- answered on the page where the
       * decision is made rather than two clicks away on a policy page.
       */}
      <FaqSection
        faqs={storeFaqs(settings, seo)}
        heading="Ordering this"
        intro={`Payment, delivery and how to reach ${settings.name}.`}
      />
    </div>
  );
}

/** The variant `?v=` names, or the first one that can be bought. */
async function selectedVariant(
  product: ProductDetail,
  searchParams: Props["searchParams"],
) {
  const requested = (await searchParams)["v"];
  return resolveVariant(
    product,
    Array.isArray(requested) ? requested[0] : requested,
  );
}

/**
 * A product printed to order: the customiser, given what only the server
 * knows -- the variant the URL asks for, and how much of each variant one
 * line may hold. Everything after that is the shopper's, in the browser.
 */
async function CustomisePanel({
  product,
  settings,
  searchParams,
  header,
}: {
  product: ProductDetail;
  settings: StoreSettings;
  searchParams: Props["searchParams"];
  header: ReactNode;
}) {
  const [selected, limits] = await Promise.all([
    selectedVariant(product, searchParams),
    getOrderLimits(),
  ]);
  // No variants at all: nothing to price, so nothing to customise.
  if (!selected || !product.mockup) return header;

  return (
    <Customizer
      // Per product: a client-side move to another product must not arrive
      // carrying this one's artwork.
      key={product.id}
      product={{
        name: product.name,
        mockup: product.mockup,
        minOrderQty: product.minOrderQty,
        priceBreaks: product.priceBreaks,
        trackInventory: product.trackInventory,
        options: product.options,
        printAreas: product.printAreas,
        // The same ceiling the cart enforces, worked out here because
        // lib/limits.ts reads the database.
        variants: product.variants.map((variant) => ({
          id: variant.id,
          sku: variant.sku,
          label: variant.label,
          priceMinor: variant.priceMinor,
          compareAtMinor: variant.compareAtMinor,
          stock: variant.stock,
          selection: variant.selection,
          max: lineCeiling(
            {
              trackInventory: product.trackInventory,
              maxPerOrder: product.maxPerOrder,
              stock: variant.stock,
            },
            limits,
          ),
        })),
      }}
      initialVariantId={selected.id}
      currency={settings.currency}
      locale={settings.locale}
      header={header}
      smallPrint={settings.codNote}
    />
  );
}

/** Price, option picker and availability -- everything that `?v=` changes. */
async function BuyPanel({
  product,
  settings,
  searchParams,
}: {
  product: ProductDetail;
  settings: StoreSettings;
  searchParams: Props["searchParams"];
}) {
  const selected = await selectedVariant(product, searchParams);

  const { currency, locale } = settings;
  const soldOut = product.trackInventory && product.totalStock <= 0;
  const variantSoldOut =
    !selected || (product.trackInventory && selected.stock <= 0);

  // A compareAt that is not actually higher than the price is not a sale, and
  // showing "Save ₨0" next to an identical struck-through figure reads as a
  // bug. An imported catalogue has plenty of those.
  const onSale =
    selected !== null &&
    selected.compareAtMinor !== null &&
    selected.compareAtMinor > selected.priceMinor;

  // The quantity field offers exactly what the cart will accept: stock when
  // the product tracks it, capped by the product's own per-order limit and the
  // store-wide one. lib/limits.ts owns that arithmetic for all three layers.
  const limits = await getOrderLimits();
  const max = selected
    ? lineCeiling(
        {
          trackInventory: product.trackInventory,
          maxPerOrder: product.maxPerOrder,
          stock: selected.stock,
        },
        limits,
      )
    : 0;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="font-display text-4xl text-ink">
          {formatMoney(selected?.priceMinor ?? product.minPriceMinor, currency, locale)}
        </p>
        <p className="text-ink-soft">each</p>
        {onSale && selected?.compareAtMinor ? (
          <>
            <s className="text-ink-soft">
              {formatMoney(selected.compareAtMinor, currency, locale)}
            </s>
            {/* Process yellow: the one loud thing in the panel, and it is the saving. */}
            <span className="bg-yellow px-2 py-0.5 text-sm font-bold text-black">
              Save{" "}
              {formatMoney(
                selected.compareAtMinor - selected.priceMinor,
                currency,
                locale,
              )}
            </span>
          </>
        ) : null}
      </div>

      {selected ? (
        <VariantPicker product={product} selected={selected} />
      ) : null}

      <Availability
        soldOut={soldOut}
        variantSoldOut={variantSoldOut}
        stock={selected?.stock ?? 0}
        isLowStock={product.trackInventory && (selected?.isLowStock ?? false)}
        hasOptions={product.options.length > 0}
        madeToOrder={!product.trackInventory}
      />

      {selected ? (
        <BulkPrices
          breaks={product.priceBreaks}
          priceMinor={selected.priceMinor}
          currency={currency}
          locale={locale}
        />
      ) : null}

      {selected ? (
        <AddToCartForm
          // A new variant is a new form: its quantity starts again at the minimum.
          key={selected.id}
          variantId={selected.id}
          min={product.minOrderQty}
          max={max}
          soldOut={variantSoldOut}
          label={
            product.options.length > 0
              ? `${product.name}, ${selected.label}`
              : product.name
          }
        />
      ) : null}

      <p className="text-sm text-ink-soft">
        {settings.codNote}
        {selected ? ` SKU ${selected.sku}` : ""}
      </p>
    </div>
  );
}

/** One line on whether it can be had: a chip of ink, the state, and what it means. */
function Availability({
  soldOut,
  variantSoldOut,
  stock,
  isLowStock,
  hasOptions,
  madeToOrder,
}: {
  soldOut: boolean;
  variantSoldOut: boolean;
  stock: number;
  isLowStock: boolean;
  hasOptions: boolean;
  /** The product does not track inventory, so none of the above applies. */
  madeToOrder: boolean;
}) {
  const [ink, state, note] = madeToOrder
    ? ["bg-cyan", "Made to order", "Produced once your order is placed."]
    : soldOut
      ? ["bg-magenta", "Sold out", "Every option is out of stock."]
      : variantSoldOut
        ? [
            "bg-magenta",
            "Sold out",
            hasOptions
              ? "This option is gone. Try another above."
              : "This product is out of stock.",
          ]
        : isLowStock
          ? ["bg-yellow", "Low stock", `Only ${stock} left.`]
          : ["bg-cyan", "In stock", "Ready to ship."];

  return (
    <p className="flex items-baseline gap-2.5 text-ink-soft">
      <span aria-hidden="true" className={`size-2.5 shrink-0 ${ink}`} />
      <span>
        <strong className="font-bold text-ink">{state}.</strong> {note}
      </span>
    </p>
  );
}

/**
 * A CSS-only gallery: the images sit in a scroll-snapping track and the
 * thumbnails are fragment links into it, so it works without JavaScript.
 *
 * A product with no photographs is shown as its mockup -- the drawing is the
 * honest picture of something that does not exist until it is printed.
 */
function Gallery({
  product,
  soldOut,
}: {
  product: ProductDetail;
  soldOut: boolean;
}) {
  if (product.images.length === 0) {
    return getMockup(product.mockup) ? (
      <div className="crop m-4">
        <MockupView
          mockup={product.mockup}
          className="mx-auto w-full max-w-[42svh] lg:max-w-none"
          title={product.name}
        />
      </div>
    ) : (
      <div className="flex aspect-square items-center justify-center bg-surface text-ink-soft">
        No photo of this product yet
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="relative overflow-hidden bg-surface">
        {/* No scrollbar on either row: the thumbnails below are the control,
            and a classic bar across the bottom of a product photo is the first
            thing you see on it. Both stay scrollable and keyboard-reachable. */}
        <ul className="scroll-none flex snap-x snap-mandatory overflow-x-auto">
          {product.images.map((image, index) => (
            <li
              key={image.id}
              id={`image-${image.id}`}
              className="relative aspect-square w-full shrink-0 snap-start"
            >
              <Image
                src={image.path}
                alt={image.alt ?? product.name}
                fill
                sizes="(min-width: 1024px) 55vw, 100vw"
                className="object-cover"
                priority={index === 0}
              />
            </li>
          ))}
        </ul>
        {soldOut ? (
          <span className="pointer-events-none absolute bottom-0 left-0 bg-yellow px-3 py-1.5 font-bold text-black">
            Sold out
          </span>
        ) : null}
      </div>

      {product.images.length > 1 ? (
        <ul className="scroll-none flex gap-2 overflow-x-auto p-1">
          {product.images.map((image, index) => (
            <li key={image.id}>
              <a
                href={`#image-${image.id}`}
                aria-label={`Show image ${index + 1}`}
                className="relative block size-16 overflow-hidden inset-ring-1 inset-ring-border-subtle hover:inset-ring-ink"
              >
                <Image
                  src={image.path}
                  alt=""
                  fill
                  sizes="64px"
                  className="object-cover"
                />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

async function Related({
  categorySlug,
  excludeId,
  currency,
  locale,
}: {
  categorySlug: string | null;
  excludeId: string;
  currency: string;
  locale: string;
}) {
  const related = await getRelatedProducts(categorySlug, excludeId, 4);
  if (related.length === 0) return null;

  return (
    <section className="space-y-8">
      <h2 className="text-4xl text-ink sm:text-5xl">You may also like</h2>
      <ProductGrid products={related} currency={currency} locale={locale} />
    </section>
  );
}

/**
 * Approved reviews for this product. Rendered as text, never as HTML: a review
 * body is untrusted input that an admin approved, not sanitised.
 */
async function Reviews({
  productId,
  average,
  count,
}: {
  productId: string;
  average: number | null;
  count: number;
}) {
  const reviews = await getProductReviews(productId);
  if (reviews.length === 0) return null;

  return (
    <section id="reviews" className="scroll-mt-24 space-y-6">
      <RatingSummary average={average} count={count} size="md" />

      <ul className="grid gap-4 sm:grid-cols-2">
        {reviews.map((review) => (
          <li key={review.id} className="space-y-2.5 bg-surface p-5">
            <Stars value={review.rating} />
            {review.title ? (
              <p className="font-display text-2xl text-ink">{review.title}</p>
            ) : null}
            <p className="max-w-[65ch] text-ink-soft">{review.body}</p>
            <p className="text-sm text-ink">{review.authorName}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
