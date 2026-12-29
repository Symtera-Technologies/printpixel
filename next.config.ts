import type { NextConfig } from "next";
import { HTML_LIMITED_BOT_UA_RE } from "next/dist/shared/lib/router/utils/html-bots";

/**
 * Agents that must be handed finished metadata rather than a stream.
 *
 * The catalogue pages read searchParams in generateMetadata -- that is what
 * makes ?page=2 canonical to itself and a sorted view noindex -- so on those
 * routes the <head> tags resolve at request time. Next streams them for a
 * normal visitor and blocks for anything on this list, which by default
 * covers Google, Bing and the social unfurlers but not the agents that read
 * a page to answer a question. Those are added here: a crawler that only
 * parses <head> would otherwise miss the canonical and the noindex entirely.
 *
 * Composed from Next's own list rather than copied, because setting this
 * option REPLACES the default. A copy would silently stop covering a bot the
 * day Next added one; this way the import breaking is a loud build error.
 */
const ANSWER_ENGINE_UA_RE =
  /GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-User|Claude-SearchBot|PerplexityBot|Perplexity-User|Bytespider|CCBot|meta-externalagent/;

const nextConfig: NextConfig = {
  // Set by `next upgrade --agent=security`: it tells Next this app takes
  // security patches through the agent upgrade flow, so the advisory nudge
  // stops interrupting `next dev` and `next build`.
  experimental: {
    agentUpgrade: "security",
    serverActions: {
      // lib/uploads.ts accepts an image up to 8MB, but a Server Action body
      // defaults to 1MB -- so every upload between the two died in the
      // transport before our own validation ever saw the file, with a 413 that
      // reaches the browser as React's opaque "An unexpected response was
      // received from the server." A logo squeaked under 1MB; a hero banner,
      // being the full width of the page, did not.
      //
      // The limit counts the whole raw body, so it has to cover the largest
      // form rather than the largest file: the product gallery takes ten at
      // 8MB each. 32mb is that batch at the size phone photos actually are
      // (2-3MB), with room for the multipart boundaries and the other fields.
      // Ten genuinely-8MB files still fail; the alternative is an 82mb cap on
      // every action in the app, including the public ones, which is the DDoS
      // surface this setting exists to close.
      //
      // The CSV importer does NOT need this -- it posts to a route handler
      // (app/admin/import/upload), which has no such limit. That is also the
      // escape hatch if the gallery ever needs the full 82mb.
      bodySizeLimit: "32mb",
    },
  },
  cacheComponents: true,
  // `npm run package:cpanel` sets this to build a self-contained server
  // (.next/standalone) for shared hosting, where nothing can be installed or
  // built. An ordinary build, and `next start`, are unchanged.
  output: process.env.BUILD_STANDALONE === "1" ? "standalone" : undefined,
  partialPrefetching: true,
  htmlLimitedBots: new RegExp(
    `${HTML_LIMITED_BOT_UA_RE.source}|${ANSWER_ENGINE_UA_RE.source}`,
    "i",
  ),
  images: {
    // Uploads are served by app/media/[...path]/route.ts, which is the only
    // local path the image optimizer may read. Without this, the optimizer
    // would happily resize any same-origin URL. `search: ""` forbids a query
    // string, so nobody can mint unlimited cache entries off one image.
    localPatterns: [{ pathname: "/media/**", search: "" }],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
