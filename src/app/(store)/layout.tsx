import type { Viewport } from "next";
import Form from "next/form";
import Link from "next/link";
import { Suspense } from "react";
import { preload } from "react-dom";
import { connection } from "next/server";
import { getCmsPageLinks } from "@/lib/catalog";
import { getSettings } from "@/lib/settings";
import { getTheme } from "@/lib/theme";
import { themeCss } from "@/lib/theme-css";
import {
  AccountLink,
  AccountLinkFallback,
} from "@/components/store/account-link";
import { CartBadge, CartLinkFallback } from "@/components/store/cart-badge";
import { Lockup } from "@/components/store/shell/logo";
import { MobileMenu } from "@/components/store/shell/mobile-menu";
import { CATEGORIES, QUOTE_HREF, vars } from "@/components/store/shell/nav";
import { WhatsappButton } from "@/components/store/whatsapp-button";
import "../brand.css";

// The browser's own chrome goes black with the page.
export const viewport: Viewport = { themeColor: "#000000" };

/**
 * The year in the footer's copyright line.
 *
 * `new Date()` is request-time data, and this layout wraps every storefront
 * page -- reading the clock directly here took the whole site out of the
 * prerender with "encountered the unstable value `new Date()`". `connection()`
 * says so explicitly, and the Suspense boundary around it keeps that cost to
 * these four characters instead of the page.
 *
 * Only reached when no copyright line is configured; a configured one needs
 * no clock and stays static.
 */
async function CurrentYear() {
  await connection();
  return <>{new Date().getFullYear()}</>;
}

/**
 * Product search: a GET form to the catalogue, so it works with scripting
 * off and is a client-side navigation with it on.
 */
function Search() {
  return (
    <Form className="search" role="search" action="/products">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        aria-hidden="true"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.6-3.6" />
      </svg>
      <input
        type="search"
        name="q"
        placeholder="Search products"
        aria-label="Search products"
      />
    </Form>
  );
}

/*
 * The footer's two columns of CMS pages, by slug. A page is linked only while
 * it is published and under its own title, so unpublishing one removes the
 * link instead of leaving a 404 in the footer. Anything published that is not
 * named here still gets a link, at the end of the second column.
 */
const HELP_PAGES = ["how-it-works", "artwork-help", "faqs", "shipping", "returns"];
const COMPANY_PAGES = ["about", "contact", "privacy", "terms"];

/**
 * The storefront shell: announcement bar, sticky header, footer.
 *
 * Everything this layout reads comes from a Cache Function, so the whole
 * shell is part of the static shell. Two things in the header are per-visitor
 * -- the account link and the cart badge, each of which reads a cookie -- and
 * sit in their own <Suspense> boundaries, so they stream in per request.
 * Without those boundaries every storefront route would stop being
 * prerenderable.
 */
export default async function StoreLayout({ children }: LayoutProps<"/">) {
  const [settings, pages, theme] = await Promise.all([
    getSettings(),
    getCmsPageLinks(),
    getTheme(),
  ]);

  // Every page is set in this one file, so it is worth asking for before the
  // stylesheet that names it has been parsed.
  preload("/brand/BricolageGrotesque.woff2", {
    as: "font",
    type: "font/woff2",
    crossOrigin: "anonymous",
  });

  const titles = new Map(pages.map((page) => [page.slug, page.title]));
  const column = (slugs: string[]) =>
    slugs
      .filter((slug) => titles.has(slug))
      .map((slug) => ({ slug, title: titles.get(slug)! }));
  // The quote page has its own link below, under the name the buttons use.
  const known = [...HELP_PAGES, ...COMPANY_PAGES, "custom-quote"];
  const companyPages = [
    ...column(COMPANY_PAGES),
    ...pages.filter((page) => !known.includes(page.slug)),
  ];

  // Contact details are the shop's to give. Nothing is shown, not even the
  // column's heading, until settings hold at least one.
  const hasContact = Boolean(
    settings.whatsappNumber ||
      settings.phone ||
      settings.supportEmail ||
      settings.address,
  );

  const lockup = (
    <Lockup
      name={settings.name}
      logoPath={settings.logoPath}
      logoWidth={settings.logoWidth}
    />
  );

  // `flex-1`, so this shell fills the body's height: it is a flex item in the
  // body's column, and `.store-main` below takes the slack, which is what
  // keeps the footer at the bottom of a short page. `pp` is the scope every
  // storefront style hangs on (see brand.css).
  return (
    <div className="pp flex flex-1 flex-col bg-background text-ink">
      {/*
       * The shop's own palette, restating the custom properties globals.css
       * defines. It only has to come later in the document to win, which is
       * why there is no !important here and why the admin -- which does not
       * render this layout -- keeps the built-in neutral palette whatever the
       * storefront is wearing.
       */}
      <style>{themeCss(theme)}</style>

      <a className="skip" href="#main">
        Skip to content
      </a>

      <div className="announce bar-cmyk">
        <p>
          Custom size or bulk order?{" "}
          <Link href={QUOTE_HREF}>Request a quote</Link>
        </p>
      </div>

      <header className="site-header">
        <div className="wrap">
          <Link className="logo" href="/" aria-label={`${settings.name} home`}>
            <Lockup
              name={settings.name}
              logoPath={settings.logoPath}
              logoWidth={settings.logoWidth}
              priority
            />
          </Link>

          <nav className="nav" aria-label="Product categories">
            {CATEGORIES.map((category) => (
              <Link
                key={category.slug}
                href={`/category/${category.slug}`}
                style={vars({ "--tint": category.tint })}
              >
                {category.label}
              </Link>
            ))}
            <Link href="/products" style={vars({ "--tint": "var(--y)" })}>
              All products
            </Link>
          </nav>

          <Search />

          {/* Like the cart badge: it reads a cookie, so it needs its own
              boundary or the whole storefront stops prerendering. */}
          <Suspense fallback={<AccountLinkFallback />}>
            <AccountLink />
          </Suspense>

          <Suspense fallback={<CartLinkFallback />}>
            <CartBadge />
          </Suspense>

          <MobileMenu>
            <div className="menu-top">
              <span className="logo">{lockup}</span>
              <button
                className="icon-btn"
                type="button"
                data-close
                aria-label="Close menu"
                {...{ commandfor: "menu", command: "close" }}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <path d="m5 5 14 14M19 5 5 19" />
                </svg>
              </button>
            </div>
            <Search />
            <nav className="menu-nav" aria-label="Product categories">
              {CATEGORIES.map((category) => (
                <Link
                  key={category.slug}
                  href={`/category/${category.slug}`}
                  style={vars({ "--tint": category.tint })}
                >
                  {category.name}
                </Link>
              ))}
              <Link href="/products" style={vars({ "--tint": "var(--y)" })}>
                All products
              </Link>
            </nav>
            <Link className="btn" href={QUOTE_HREF}>
              Request a quote
            </Link>
          </MobileMenu>
        </div>
      </header>

      <main id="main" className="store-main">
        {children}
      </main>

      <footer className="site-footer">
        <div className="wrap">
          <div
            className="foot-grid"
            style={vars({ "--cols": hasContact ? 4 : 3 })}
          >
            <div className="foot-brand">
              <Link
                className="logo"
                href="/"
                aria-label={`${settings.name} home`}
              >
                {lockup}
              </Link>
              {settings.tagline ? <p>{settings.tagline}</p> : null}
            </div>

            <nav className="foot-col" aria-label="Products">
              <h3>Products</h3>
              <ul>
                {CATEGORIES.map((category) => (
                  <li key={category.slug}>
                    <Link href={`/category/${category.slug}`}>
                      {category.name}
                    </Link>
                  </li>
                ))}
                <li>
                  <Link href="/products">All products</Link>
                </li>
              </ul>
            </nav>

            <nav className="foot-col" aria-label="Help">
              <h3>Help</h3>
              <ul>
                {column(HELP_PAGES).map((page) => (
                  <li key={page.slug}>
                    <Link href={`/p/${page.slug}`}>{page.title}</Link>
                  </li>
                ))}
                {/* Finding an order again is a thing people come back for,
                    so both routes to it live here rather than in the nav. */}
                <li>
                  <Link href="/order/lookup">Track an order</Link>
                </li>
                <li>
                  <Link href="/account">Your account</Link>
                </li>
              </ul>
            </nav>

            <nav className="foot-col" aria-label="Company">
              <h3>Company</h3>
              <ul>
                {companyPages.map((page) => (
                  <li key={page.slug}>
                    <Link href={`/p/${page.slug}`}>{page.title}</Link>
                  </li>
                ))}
                <li>
                  <Link href={QUOTE_HREF}>Request a quote</Link>
                </li>
              </ul>
            </nav>

            {hasContact ? (
              <div className="foot-col">
                <h3>Talk to us</h3>
                <ul>
                  {settings.whatsappNumber ? (
                    <li>
                      <a
                        href={`https://wa.me/${settings.whatsappNumber}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        WhatsApp
                      </a>
                    </li>
                  ) : null}
                  {settings.phone ? (
                    <li>
                      {/* tel: so a phone dials it. Spaces and dashes are
                          stripped for the href and kept in the text, where
                          they are what makes the number legible. */}
                      <a href={`tel:${settings.phone.replace(/[^\d+]/g, "")}`}>
                        {settings.phone}
                      </a>
                    </li>
                  ) : null}
                  {settings.supportEmail ? (
                    <li>
                      <a href={`mailto:${settings.supportEmail}`}>
                        {settings.supportEmail}
                      </a>
                    </li>
                  ) : null}
                  {settings.address ? (
                    <li>
                      <address className="whitespace-pre-line">
                        {settings.address}
                      </address>
                    </li>
                  ) : null}
                </ul>
              </div>
            ) : null}
          </div>

          {/* The name, set as wide as the sheet. Decoration: the logo above
              already says it to a screen reader. */}
          <p className="wordmark reg" aria-hidden="true">
            {settings.name}
          </p>

          {/*
           * The year is computed per request rather than stored, so it is
           * never last year's -- and an admin who wants different wording
           * entirely sets it in settings.
           */}
          <p className="legal">
            {settings.copyrightNote || (
              <>
                {"© "}
                <Suspense fallback={null}>
                  <CurrentYear />
                </Suspense>
                {` ${settings.name}. All rights reserved.`}
              </>
            )}
          </p>
        </div>
      </footer>

      <WhatsappButton
        number={settings.whatsappNumber}
        message={settings.whatsappMessage}
        storeName={settings.name}
      />
    </div>
  );
}
