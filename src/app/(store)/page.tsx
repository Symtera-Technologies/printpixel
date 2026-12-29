import Link from "next/link";
import type { Metadata } from "next";
import { getCategories, listProducts } from "@/lib/catalog";
import { getSettings } from "@/lib/settings";
import {
  getSeoSettings,
  organizationJsonLd,
  socialCard,
  websiteJsonLd,
} from "@/lib/seo";
import { JsonLd } from "@/components/store/json-ld";
import { HomeMotion } from "@/components/store/home/home-motion";
import { Model, type ModelName } from "@/components/store/home/models";
import { CATEGORIES, QUOTE_HREF, vars } from "@/components/store/shell/nav";
import "@/components/store/home/home.css";

export async function generateMetadata(): Promise<Metadata> {
  "use cache";
  // Reads only cached store settings, so the title ships in the static HTML
  // instead of streaming in after it.
  const [settings, seo] = await Promise.all([getSettings(), getSeoSettings()]);
  const title = `${settings.name} | Custom printing for businesses, events and brands`;
  const description =
    "Order custom packaging, business cards, stickers, signs, apparel and promotional gifts online, or request a quote for bulk orders and custom sizes.";

  return {
    title,
    description,
    alternates: { canonical: "/" },
    ...socialCard({
      settings,
      seo,
      path: "/",
      title,
      description,
      // The last frame of the hero: the printer taken apart, inks flying.
      image: "/brand/hero-end.webp",
    }),
  };
}

/*
 * What each category tile adds to its entry in CATEGORIES: the model that
 * stands on it, what the category holds, and the ink the sheet is printed in.
 * The last of the five is a black sheet, so the row of six does not end on
 * two tiles of the same colour as the row above.
 */
const TILES: { model: ModelName; list: string; tint?: string }[] = [
  {
    model: "pizza",
    list: "Pizza boxes, sweet boxes, food boxes, food bags, tissue boxes",
  },
  {
    model: "brochure",
    list: "Business cards, brochures, flyers, posters, rack cards, door hangers, thank-you cards, stamps",
  },
  {
    model: "standee",
    list: "Stickers, plastic tabletop signs, display frames, Vinyl Banners, Panaflex Standees",
  },
  { model: "hoodie", list: "T-shirts, polo shirts, hoodies, caps" },
  {
    model: "tote",
    list: "Mugs, bottles, pens, mouse pads, key chains, pin badges, bags, calendars",
    tint: "#16171b",
  },
];

/*
 * The eight products on the gang-run sheet. Fixed, like the tiles: each has a
 * model built for it, and the slugs are the ones the catalogue is seeded with.
 */
const POPULAR: {
  slug: string;
  name: string;
  model: ModelName;
  category: (typeof CATEGORIES)[number]["slug"];
  tint: string;
}[] = [
  { slug: "business-cards", name: "Business cards", model: "cards", category: "marketing-business", tint: "var(--c)" },
  { slug: "stickers", name: "Stickers", model: "stickers", category: "labels-stickers-signs", tint: "var(--m)" },
  { slug: "food-boxes", name: "Food boxes", model: "foodbox", category: "packaging-food", tint: "var(--y)" },
  { slug: "custom-t-shirt", name: "T-shirts", model: "tee", category: "apparel", tint: "var(--c)" },
  { slug: "custom-mug", name: "Mugs", model: "mug", category: "promotional-gifts", tint: "var(--m)" },
  { slug: "flyers", name: "Flyers", model: "flyers", category: "marketing-business", tint: "var(--y)" },
  { slug: "vinyl-banner", name: "Vinyl Banners", model: "banner", category: "labels-stickers-signs", tint: "var(--c)" },
  { slug: "calendars", name: "Calendars", model: "calendar", category: "promotional-gifts", tint: "var(--m)" },
];

const STEPS = [
  { tint: "var(--m)", title: "Customise it", body: "Set the size, material, finish and quantity. Unusual specs go through a quote." },
  { tint: "var(--y)", title: "Upload artwork", body: "Send a print-ready file, or ask us for design help." },
  { tint: "var(--paper)", title: "Approve the proof", body: "We send you a proof. Printing starts when you approve it." },
  { tint: "var(--paper)", title: "Receive delivery", body: "We print, pack and deliver, with status updates along the way." },
];

const PLATES = [
  { letter: "C", ink: "c", tint: "var(--c)" },
  { letter: "M", ink: "m", tint: "var(--m)" },
  { letter: "Y", ink: "y", tint: "var(--y)" },
  { letter: "K", ink: "k", tint: "var(--paper)" },
];

const categoryName = (slug: string) =>
  CATEGORIES.find((category) => category.slug === slug)?.name;

const count = (n: number) => `${n} ${n === 1 ? "product" : "products"}`;

/**
 * The home page: a coded page, section for section the approved design in
 * docs/static-home. The markup is all here and in models.tsx, on the server;
 * <HomeMotion> wraps it and adds the scroll and pointer animation.
 *
 * The numbers on it are the catalogue's own. Every read is a Cache Function,
 * so the whole page prerenders and an admin change invalidates it by tag.
 */
export default async function HomePage() {
  const [settings, seo, categories, catalogue] = await Promise.all([
    getSettings(),
    getSeoSettings(),
    getCategories(),
    listProducts({ pageSize: 1 }),
  ]);
  const total = catalogue.total;
  const counts = new Map(
    categories.map((category) => [category.slug, category.productCount]),
  );

  // What the page may say about reaching the shop depends on what the shop
  // has actually given: no number is implied where settings hold none.
  const channels = [
    settings.whatsappNumber && "on WhatsApp",
    settings.phone && "by phone",
  ].filter(Boolean);
  const reach = channels.length
    ? `Ask about your design before you order, ${channels.join(" or ")}.`
    : "Ask about your design before you order, through the contact page.";

  const chips = [
    { code: "C100 M0 Y0 K0", tint: "var(--c)", title: "Sharp, accurate colour", body: "Your order is printed from the proof you approved, so what arrives matches what you signed off." },
    { code: "C0 M100 Y0 K0", tint: "var(--m)", title: "Made to your spec", body: "Choose the size, material, colour and finish. If it is not listed, request a quote." },
    { code: "C0 M0 Y100 K0", tint: "var(--y)", title: "People you can reach", body: reach },
    { code: "C0 M0 Y0 K100", tint: "#0a0a0c", on: "var(--paper)", title: "Clear delivery times", body: "See the production time and estimated delivery on every product before you order." },
  ];

  return (
    <HomeMotion>
      {/*
       * The shop as an entity, stated once on the home page. Every other page
       * points at these two @ids rather than redescribing the business, which
       * is what lets a consumer treat the whole site as one organization.
       */}
      <JsonLd data={organizationJsonLd(settings, seo)} />
      <JsonLd data={websiteJsonLd(settings)} />

      {/* HERO: the video is scrubbed by scroll while .hero-pin stays stuck */}
      <section className="hero" id="top" aria-labelledby="hero-title">
        <div className="hero-pin">
          <div className="hero-media">
            {/* Plain <img>, not next/image: which still to show is a media
                query's decision (a phone crop, and the last frame instead of
                the first under reduced motion), and the files are already
                the size they are shown at. */}
            <picture>
              <source
                media="(prefers-reduced-motion: reduce) and (max-width: 56.25rem)"
                srcSet="/brand/hero-end-mobile.webp"
              />
              <source
                media="(prefers-reduced-motion: reduce)"
                srcSet="/brand/hero-end.webp"
              />
              <source
                media="(max-width: 56.25rem)"
                srcSet="/brand/hero-start-mobile.webp"
              />
              <img
                src="/brand/hero-start.webp"
                alt="A flatbed printer, shown assembled and then taken apart with cyan, magenta and yellow ink bursting out of it"
                fetchPriority="high"
              />
            </picture>
            {/* The two below have no source until the script gives them one. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="hero-end"
              alt=""
              data-src="/brand/hero-end.webp"
              data-src-small="/brand/hero-end-mobile.webp"
            />
            <video
              className="hero-video"
              muted
              playsInline
              preload="auto"
              tabIndex={-1}
              aria-hidden="true"
              disablePictureInPicture
              data-src="/brand/hero.mp4"
              data-src-small="/brand/hero-mobile.mp4"
            />
          </div>
          <div className="wrap hero-copy">
            <h1 id="hero-title">Your ideas, printed in colour.</h1>
            <p className="lead">
              Custom printing for businesses, events and everyday brands. Order
              online, or request a quote for custom sizes and bulk orders.
            </p>
            <div className="actions">
              <a className="btn" href="#categories">
                Explore our products
              </a>
              <Link className="btn btn--ghost" href={QUOTE_HREF}>
                Request a quote
              </Link>
            </div>
          </div>
          <div className="wrap hero-meter" aria-hidden="true">
            <ul className="inks">
              {PLATES.map((plate, i) => (
                <li
                  key={plate.letter}
                  style={vars({ "--i": i, "--tint": plate.tint })}
                >
                  {plate.letter}
                  <i />
                </li>
              ))}
            </ul>
            <span className="hint">Scroll to take the printer apart</span>
          </div>
        </div>
      </section>

      {/* CATEGORIES */}
      <section
        className="section cats"
        id="categories"
        aria-labelledby="cats-title"
      >
        <div className="wrap">
          <div className="section-head">
            <h2 className="reg" id="cats-title">
              Shop by category
            </h2>
            <p>
              {count(total)} in five categories, from pizza boxes to pin
              badges.
            </p>
          </div>
          <ul className="cat-grid">
            {CATEGORIES.map((category, i) => {
              const tile = TILES[i];
              const products = counts.get(category.slug);
              return (
                <li
                  key={category.slug}
                  className={tile.tint ? "cat cat--k" : "cat"}
                  style={vars(
                    tile.tint
                      ? { "--tint": tile.tint, "--on": "var(--paper)" }
                      : { "--tint": category.tint },
                  )}
                >
                  <div className="cat-flip">
                    <Link
                      className="cat-sheet"
                      href={`/category/${category.slug}`}
                      data-tilt
                    >
                      <Model name={tile.model} />
                      {products ? (
                        <span className="cat-count">{count(products)}</span>
                      ) : null}
                      <h3 className="cat-name">{category.name}</h3>
                      <p className="cat-list">{tile.list}</p>
                    </Link>
                  </div>
                </li>
              );
            })}
            <li
              className="cat cat--k cat--all"
              style={vars({ "--tint": "#16171b", "--on": "var(--paper)" })}
            >
              <div className="cat-flip">
                <Link className="cat-sheet bar-cmyk" href="/products" data-tilt>
                  <Model name="pixels" />
                  <span className="cat-count">{count(total)}</span>
                  <h3 className="cat-name">All products</h3>
                  <p className="cat-list">
                    The full catalogue, with search and filters
                  </p>
                </Link>
              </div>
            </li>
          </ul>
        </div>
      </section>

      {/* POPULAR PRODUCTS: laid out like jobs ganged on one press sheet, crop marks between them */}
      <section
        className="section popular"
        id="products"
        aria-labelledby="popular-title"
      >
        <div className="wrap">
          <div className="section-head">
            <h2 className="reg" id="popular-title">
              Popular products
            </h2>
            <Link className="btn btn--ghost" href="/products">
              See all {count(total)}
            </Link>
          </div>
          <ul className="prod-grid">
            {POPULAR.map((product) => (
              <li
                key={product.slug}
                className="prod crop"
                style={vars({ "--tint": product.tint })}
              >
                <Link
                  className="prod-link"
                  href={`/products/${product.slug}`}
                  data-tilt
                >
                  <Model name={product.model} />
                  <h3 className="prod-name">{product.name}</h3>
                  <p className="prod-note">{categoryName(product.category)}</p>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* HOW ORDERING WORKS: pinned; each step lays one ink plate onto the sheet */}
      <section
        className="process"
        id="how-it-works"
        aria-labelledby="process-title"
      >
        <div className="process-pin">
          <div className="wrap process-grid">
            <div className="process-copy">
              <h2 className="reg" id="process-title">
                How ordering works
              </h2>
              <ol className="steps">
                <li
                  className="step is-active"
                  style={vars({ "--tint": "var(--c)" })}
                >
                  <h3>Choose a product</h3>
                  <div className="step-body">
                    <p>
                      Browse {count(total)} in five categories, or search for
                      what you need.
                    </p>
                  </div>
                </li>
                {STEPS.map((step) => (
                  <li
                    key={step.title}
                    className="step"
                    style={vars({ "--tint": step.tint })}
                  >
                    <h3>{step.title}</h3>
                    <div className="step-body">
                      <p>{step.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <div className="press" aria-hidden="true">
              <div className="rig">
                <div className="turn">
                  <div className="sheet">
                    {PLATES.map((plate) => (
                      <i key={plate.ink} className={`ink ink-${plate.ink}`} />
                    ))}
                  </div>
                  {PLATES.map((plate, i) => (
                    <div
                      key={plate.ink}
                      className={plate.ink === "k" ? "plate plate-k" : "plate"}
                      style={vars({ "--n": i + 1, "--tint": plate.tint })}
                    >
                      <i className={`ink ink-${plate.ink}`} />
                      <b>{plate.letter}</b>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* WHY PRINT WITH US: four ink swatch chips */}
      <section className="section why" id="why" aria-labelledby="why-title">
        <div className="wrap">
          <div className="section-head">
            <h2 className="reg" id="why-title">
              Why print with us
            </h2>
            <p>Four things every order gets, whatever the product.</p>
          </div>
          <ul className="chips">
            {chips.map((chip) => (
              <li
                key={chip.code}
                className="chip-slot"
                style={vars(
                  chip.on
                    ? { "--tint": chip.tint, "--on": chip.on }
                    : { "--tint": chip.tint },
                )}
              >
                <article className="chip">
                  <div className="chip-ink">
                    <span className="chip-code">{chip.code}</span>
                  </div>
                  <h3>{chip.title}</h3>
                  <p>{chip.body}</p>
                </article>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* QUOTE */}
      <section className="quote" id="quote" aria-labelledby="quote-title">
        <div className="quote-sheet ring-k">
          <div className="wrap">
            <h2 id="quote-title">Custom size or bulk order? Get a quote.</h2>
            <p>
              Tell us what you need printed and how many. We reply with a price
              and your options.
            </p>
            <div className="actions">
              <Link className="btn btn--k" href={QUOTE_HREF}>
                Request a quote
              </Link>
              {settings.whatsappNumber ? (
                <a
                  className="btn btn--line"
                  href={`https://wa.me/${settings.whatsappNumber}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Chat on WhatsApp
                </a>
              ) : (
                <Link className="btn btn--line" href="/p/contact">
                  Contact us
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>
    </HomeMotion>
  );
}
