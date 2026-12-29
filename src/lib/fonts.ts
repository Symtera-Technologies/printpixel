/**
 * Every typeface the site can serve, and which CSS variable each one lands in.
 *
 * `next/font/google` has to be called at module scope, so the whole set is
 * declared here once and the two callers pick what they mount:
 *
 *   - the root layout mounts the admin's body faces plus *only* the display
 *     face the shop has chosen, so a visitor downloads one heading font, not
 *     seven (and none at all for Bricolage, which is declared in globals.css);
 *   - /admin/appearance mounts all of them, because a picker that shows every
 *     face in Geist is not a picker.
 *
 * Mounting is what costs a download. Declaring a font here only writes an
 * `@font-face` rule; nothing is fetched until text is actually set in it.
 */
import {
  DM_Serif_Display,
  Fraunces,
  Geist,
  Geist_Mono,
  Instrument_Serif,
  Outfit,
  Playfair_Display,
  Space_Grotesk,
} from "next/font/google";
import type { ThemeHeadingFont } from "./theme-css";

/*
 * The admin's body pair. Not preloaded either, for the reason spelled out
 * below: this module is in the root layout's graph, so a preload here lands
 * on every storefront page too, and the storefront sets nothing in Geist (it
 * is Bricolage Grotesque throughout, see app/brand.css). The admin pays with
 * a font swap on its first load; a shopper would have paid with two font
 * downloads ahead of the hero.
 */
export const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
  preload: false,
});

export const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  preload: false,
});

/*
 * The display faces, every one of them `preload: false`.
 *
 * That flag is not an optimisation here, it is the whole reason this works.
 * Next preloads every font it finds in a route's module graph, and this module
 * is imported by the root layout, so leaving preload on put a
 * `<link rel="preload" as="font">` for all six faces into every page -- six
 * downloads a visitor has no use for, which is worse than the single
 * hard-coded face this replaced. Mounting only the chosen variable class does
 * not help: preloading does not look at what is mounted.
 *
 * With it off, nothing is fetched until text is actually set in the face, so a
 * visitor gets exactly the one the shop picked. The cost is that the headings
 * paint in the fallback first and swap when it lands, which is what
 * `display: "swap"` and the real serif/sans second in each stack are for: the
 * swap is serif-to-serif, not sans-to-serif, so the reflow is small.
 *
 * The same goes for the body pair above.
 */
const fraunces = Fraunces({
  variable: "--font-display-fraunces",
  subsets: ["latin"],
  display: "swap",
  preload: false,
});

const playfair = Playfair_Display({
  variable: "--font-display-playfair",
  subsets: ["latin"],
  display: "swap",
  preload: false,
});

const dmSerif = DM_Serif_Display({
  variable: "--font-display-dmserif",
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  display: "swap",
  preload: false,
});

const instrumentSerif = Instrument_Serif({
  variable: "--font-display-serif",
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  display: "swap",
  preload: false,
});

const spaceGrotesk = Space_Grotesk({
  variable: "--font-display-grotesk",
  subsets: ["latin"],
  display: "swap",
  preload: false,
});

const outfit = Outfit({
  variable: "--font-display-outfit",
  subsets: ["latin"],
  display: "swap",
  preload: false,
});

/**
 * The class that puts a face's variable on an element.
 *
 * `sans` is empty on purpose: that choice is the body face, which is mounted
 * on every page already, so picking it genuinely costs nothing.
 */
export const HEADING_FONT_CLASS: Record<ThemeHeadingFont, string> = {
  fraunces: fraunces.variable,
  playfair: playfair.variable,
  dmserif: dmSerif.variable,
  serif: instrumentSerif.variable,
  grotesk: spaceGrotesk.variable,
  outfit: outfit.variable,
  sans: "",
  // Self-hosted and declared in globals.css; there is no variable to mount.
  bricolage: "",
};

/** All of them at once, for the one screen that has to show every face. */
export const ALL_HEADING_FONT_CLASSES = Object.values(HEADING_FONT_CLASS)
  .filter(Boolean)
  .join(" ");
