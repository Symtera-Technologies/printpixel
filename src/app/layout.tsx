import type { Metadata } from "next";
import { HEADING_FONT_CLASS, geistMono, geistSans } from "@/lib/fonts";
import { getSettings } from "@/lib/settings";
import { absoluteUrl, getSeoSettings, siteUrl } from "@/lib/seo";
import { getTheme } from "@/lib/theme";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  "use cache";
  // Cached settings only, so this resolves at build time and the store name
  // ships in the initial HTML of every route.
  const [settings, seo] = await Promise.all([getSettings(), getSeoSettings()]);
  // What a shared link shows: the shop's own logo once it has uploaded one,
  // and until then the last frame of the hero, which is the brand in one
  // picture.
  const card = absoluteUrl(settings.logoPath || "/brand/hero-end.webp");

  return {
    // A string, not a URL instance: `use cache` can only return serializable
    // values, and a URL is not one.
    metadataBase: new URL(siteUrl()).toString(),
    // Pages that set their own title replace this; the rest inherit it.
    title: { default: settings.name, template: `%s` },
    // The four-pixel mark until the shop uploads its own. /favicon.ico is the
    // same mark, for the clients that ask for that path without reading this.
    icons: settings.faviconPath
      ? { icon: { url: settings.faviconPath, type: "image/webp" } }
      : { icon: { url: "/brand/favicon.svg", type: "image/svg+xml" } },
    description: settings.tagline || undefined,
    applicationName: settings.name,
    /*
     * Inherited by every page that does not say otherwise. The three `max-`
     * directives are the opt-in: without them Google truncates snippets and
     * shows a thumbnail-sized image, which on a shop means the price and the
     * product shot both get cut. The per-page noindex on the cart, checkout
     * and receipt routes overrides this, as metadata merging is per field.
     */
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        "max-image-preview": "large",
        "max-snippet": -1,
        "max-video-preview": -1,
      },
    },
    // Search Console and Bing Webmaster Tools, typed in at /admin/settings so
    // claiming the site never needs a deploy.
    verification: {
      ...(seo.googleVerification ? { google: seo.googleVerification } : {}),
      ...(seo.bingVerification
        ? { other: { "msvalidate.01": seo.bingVerification } }
        : {}),
    },
    // Defaults for every share of any page; pages override title/description
    // and a product overrides the image with its own shot.
    openGraph: {
      type: "website",
      siteName: settings.name,
      locale: settings.locale || "en",
      url: siteUrl(),
      title: settings.name,
      description: settings.tagline || undefined,
      images: [{ url: card, alt: settings.name }],
    },
    twitter: {
      card: "summary_large_image",
      title: settings.name,
      description: settings.tagline || undefined,
      ...(seo.twitterHandle ? { site: seo.twitterHandle } : {}),
      images: [card],
    },
  };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Cached, so the class is part of the prerendered shell rather than
  // something the page has to wait for.
  const theme = await getTheme();

  return (
    <html
      lang="en"
      /*
       * The storefront scrolls smoothly to its anchors (brand.css). This is
       * what tells Next to switch that off for the jump to the top of a new
       * page, which should not be a slide.
       */
      data-scroll-behavior="smooth"
      /*
       * `no-js` is removed by the inline script below the moment scripting is
       * available, so CSS can tell a page that will be enhanced from one that
       * will not, before anything has hydrated.
       */
      /*
       * Geist is the face of a page outside both shells (the packing slips)
       * and of every `font-mono`. The storefront and the back office set
       * everything else in Bricolage Grotesque from their own stylesheets
       * (brand.css, admin/admin.css), so the only other thing mounted here is
       * the heading face the shop has chosen, when that is a next/font one.
       */
      className={`no-js h-full antialiased ${geistSans.variable} ${geistMono.variable} ${HEADING_FONT_CLASS[theme.headingFont]}`}
      /*
       * That script runs before React hydrates, so the className React is
       * holding ("no-js ...") no longer matches the DOM it finds -- which
       * React reports as a hydration mismatch on every page, in the console
       * in production and as an overlay error in dev. The mismatch is the
       * point of the trick, not a bug in it, and this is the attribute React
       * documents suppressing for exactly this case. It covers this element
       * only; a real mismatch anywhere inside still reports.
       */
      suppressHydrationWarning
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: 'document.documentElement.classList.remove("no-js")',
          }}
        />
      </head>
      {/*
       * `min-h-dvh`, not `min-h-full`. A percentage min-height resolves
       * against the parent's height, <html> has no height set, so
       * `min-height: 100%` computed to nothing and the body was only ever as
       * tall as its content. On a short page -- a one-paragraph CMS page, an
       * empty cart -- the storefront footer rode up and sat in the middle of
       * the window with blank space under it.
       *
       * `dvh` rather than `vh` so a phone's shrinking address bar does not
       * leave a strip of background below the footer.
       */}
      <body className="flex min-h-dvh flex-col font-sans">{children}</body>
    </html>
  );
}
