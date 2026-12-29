/**
 * The one place SITE_URL is read.
 *
 * Three call sites used to read `process.env["SITE_URL"]` with their own
 * `?? "http://localhost:3000"` fallback and their own trailing-slash strip --
 * app/layout.tsx for metadataBase, lib/seo.ts for canonicals and JSON-LD, and
 * lib/order-mail.ts for the lookup link inside a customer's confirmation
 * email. Three fallbacks mean a deploy that forgets the variable does not
 * fail; it quietly sends shoppers a link to a machine that is not the server.
 * The email one is the worst of the three, because it leaves the building.
 *
 * So the fallback now exists only outside production. In production an absent
 * SITE_URL throws, which stops `next build` with a message naming the
 * variable rather than shipping localhost links, and a loopback origin warns
 * once per process -- a warning rather than a throw because building and then
 * running `next start` against a local database is a legitimate smoke test,
 * and it is `npm run preflight` that turns this into a hard refusal before a
 * real deploy.
 *
 * Not marked "server-only": every caller is a server component, a route
 * handler or a library, and this module imports nothing, so the marker would
 * only add a dependency. SITE_URL is not NEXT_PUBLIC_, so a client component
 * that called this would read undefined -- which is why no client component
 * does.
 */

const FALLBACK_ORIGIN = "http://localhost:3000";

const SET_IT = [
  "Set SITE_URL to the shop's real origin, with no trailing slash --",
  'for example SITE_URL="https://shop.example.com". It is what canonical',
  "URLs, Open Graph tags, the sitemap, robots.txt and the order-lookup link",
  "in every confirmation email are built from.",
].join(" ");

/** True for an origin only this machine can open. */
function isLoopback(hostname: string): boolean {
  // IPv6 literals arrive wrapped in brackets from URL.hostname.
  const host = hostname.toLowerCase().replace(/^\[/, "").replace(/\]$/, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "::1" || host === "0.0.0.0" || host === "::") return true;
  return /^127\./.test(host);
}

/** Warned at most once, so a build does not print this on every page. */
let warnedAboutLoopback = false;

/** The deployed origin, without a trailing slash. */
export function siteUrl(): string {
  const configured = process.env["SITE_URL"]?.trim();
  const production = process.env.NODE_ENV === "production";

  if (!configured) {
    if (production) throw new Error(`SITE_URL is not set. ${SET_IT}`);
    return FALLBACK_ORIGIN;
  }

  const origin = configured.replace(/\/+$/, "");

  // Unparseable is a configuration error in any mode: layout.tsx would throw
  // on `new URL(...)` a moment later anyway, and this says which variable.
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw new Error(`SITE_URL is not a valid absolute URL. ${SET_IT}`);
  }

  if (production && isLoopback(parsed.hostname) && !warnedAboutLoopback) {
    warnedAboutLoopback = true;
    // Deliberately one line, and deliberately not the long message above: a
    // production build renders static pages in a pool of worker processes,
    // the latch below is per process, so this prints once per worker that
    // touches metadata -- a paragraph each would bury the build output.
    console.warn(
      `[site-url] SITE_URL=${origin} is loopback but NODE_ENV=production: canonical URLs, the sitemap and order-email links all point there. Run npm run preflight.`,
    );
  }

  return origin;
}

/** An absolute URL for a path on this shop. */
export function absoluteUrl(path: string): string {
  return `${siteUrl()}${path.startsWith("/") ? path : `/${path}`}`;
}
