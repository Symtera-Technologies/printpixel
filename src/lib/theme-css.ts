/**
 * The theme's shape, and the CSS it turns into.
 *
 * Deliberately free of `server-only` and of any database import: the
 * storefront shell renders this on the server, and the live preview on
 * /admin/appearance renders the *same* derivations in the browser as somebody
 * drags a colour picker. One implementation, so the preview cannot drift from
 * the thing it is previewing.
 */

export type ThemePalette = {
  /** The page itself. */
  background: string;
  /** Panels, the footer, anything laid on the page. */
  surface: string;
  /** Body text. Also what the muted tones are mixed from. */
  ink: string;
  /** Links, prices on offer, badges, notices. */
  accent: string;
  /** Primary buttons. Their text colour is worked out from it. */
  button: string;
  /** Hairlines between things. */
  border: string;
};

export const THEME_RADII = ["sharp", "soft", "round"] as const;

/**
 * The faces a shop can set its headings in.
 *
 * The key is what sits in the database, so the two that were there first --
 * `serif` and `sans` -- keep their names and their meaning and no stored row
 * needs migrating. `serif` is still Instrument Serif; it is simply no longer
 * the only serif, and it is now labelled for what it is, because "tall and
 * condensed" is a thing to choose on purpose rather than to discover on your
 * own storefront.
 */
export const THEME_HEADING_FONTS = [
  "bricolage",
  "fraunces",
  "playfair",
  "dmserif",
  "serif",
  "grotesk",
  "outfit",
  "sans",
] as const;

/**
 * Which of the two palettes a visitor sees.
 *
 * "system" follows the device; the other two are the shop deciding for
 * everybody. A shop with one palette worth looking at should be able to say
 * so rather than hoping nobody arrives with dark mode on. Print Pixel does:
 * it is always dark.
 */
export const THEME_SCHEMES = ["system", "light", "dark"] as const;

export type ThemeRadius = (typeof THEME_RADII)[number];
export type ThemeHeadingFont = (typeof THEME_HEADING_FONTS)[number];
export type ThemeScheme = (typeof THEME_SCHEMES)[number];

export type ThemeMode = "light" | "dark";

export type ThemeSettings = {
  light: ThemePalette;
  dark: ThemePalette;
  radius: ThemeRadius;
  headingFont: ThemeHeadingFont;
  scheme: ThemeScheme;
};

/** How round everything gets. `rounded-full` pills stay pills either way. */
export const RADIUS_SIZE: Record<ThemeRadius, string> = {
  sharp: "0rem",
  soft: "0.5rem",
  round: "0.875rem",
};

export const RADIUS_LABEL: Record<ThemeRadius, string> = {
  sharp: "Sharp -- square corners, the default",
  soft: "Soft -- slightly rounded",
  round: "Round -- generous corners",
};

/**
 * What each face is called in the picker, and what `--display-family` becomes.
 *
 * `stack` names the next/font variable first and a real fallback second, so a
 * face that has not arrived yet is stood in for by something of the same
 * species rather than by the body sans -- a serif heading that flashes as a
 * sans and then reflows is the most visible kind of font swap there is.
 *
 * `note` is the one thing worth knowing before picking it, written for a shop
 * owner rather than a typographer.
 */
export const HEADING_FONTS: Record<
  ThemeHeadingFont,
  { label: string; note: string; stack: string }
> = {
  // Not a next/font face: it is self-hosted and declared once in globals.css,
  // so the stack names the family itself rather than a font variable.
  bricolage: {
    label: "Bricolage Grotesque",
    note: "Print Pixel's own face. Heavy and condensed in headings, and the same family as the body text.",
    stack: '"Bricolage Grotesque", system-ui, sans-serif',
  },
  fraunces: {
    label: "Fraunces",
    note: "Soft modern serif. Warm, a little quirky, easy to live with.",
    stack: "var(--font-display-fraunces), Georgia, serif",
  },
  playfair: {
    label: "Playfair Display",
    note: "Thin hairlines against thick stems. Reads expensive; wants size.",
    stack: "var(--font-display-playfair), Georgia, serif",
  },
  dmserif: {
    label: "DM Serif Display",
    note: "Generous and even. The safe serif when nothing else fits.",
    stack: "var(--font-display-dmserif), Georgia, serif",
  },
  serif: {
    label: "Instrument Serif",
    note: "Tall and condensed. Fits long headlines; can look stretched.",
    stack: "var(--font-display-serif), Georgia, serif",
  },
  grotesk: {
    label: "Space Grotesk",
    note: "Geometric sans with odd details. Modern without being plain.",
    stack: "var(--font-display-grotesk), system-ui, sans-serif",
  },
  outfit: {
    label: "Outfit",
    note: "Rounded geometric sans. Friendly, quiet, very legible.",
    stack: "var(--font-display-outfit), system-ui, sans-serif",
  },
  sans: {
    label: "Geist",
    note: "The body face, set large. No second typeface on the page at all.",
    stack: "var(--font-geist-sans), system-ui, sans-serif",
  },
};

export const SCHEME_LABEL: Record<ThemeScheme, string> = {
  system: "Follow the visitor's device",
  light: "Always light",
  dark: "Always dark",
};

export const PALETTE_FIELDS = [
  { key: "background", label: "Page background", hint: "Behind everything." },
  { key: "surface", label: "Panels", hint: "Cards, the footer, the filter bar." },
  { key: "ink", label: "Text", hint: "The two muted tones are mixed from it." },
  { key: "accent", label: "Accent", hint: "Badges, notices, links on hover." },
  { key: "button", label: "Buttons", hint: "Add to cart, checkout, pagination." },
  { key: "border", label: "Lines", hint: "Hairlines and input borders." },
] as const satisfies readonly {
  key: keyof ThemePalette;
  label: string;
  hint: string;
}[];

/**
 * A starting point at /admin/appearance: colours, corners and a heading face,
 * but never the scheme. Which palette a visitor sees is a decision about the
 * shop's audience, not about its colours, so applying a preset leaves it
 * exactly as it was.
 */
export type ThemePreset = Omit<ThemeSettings, "scheme">;

/**
 * Print Pixel: the press itself. K for the page, paper for the type, cyan as
 * the working accent, square corners because paper has them.
 *
 * Both palettes are the same and the scheme is forced, so the storefront is
 * the black press sheet on every device: the hero video is cut on pure black
 * and a light page would show its frame. The admin does not use these; it
 * keeps the neutral palette in globals.css.
 */
const PRINT_PIXEL: ThemePalette = {
  background: "#000000",
  surface: "#101114",
  ink: "#f4f4f0",
  accent: "#00aeef",
  button: "#f4f4f0",
  // rgb(255 255 255 / .16) laid on black, as a stored colour has to be opaque.
  border: "#292929",
};

export const THEME_DEFAULTS: ThemeSettings = {
  light: PRINT_PIXEL,
  dark: PRINT_PIXEL,
  radius: "sharp",
  headingFont: "bricolage",
  scheme: "dark",
};

/**
 * Black or white, whichever can be read on top of a fill.
 *
 * A shop that picks a pale yellow for its buttons gets dark button text
 * instead of the white that used to be hard-coded. Relative luminance as WCAG
 * defines it; the threshold is where the contrast ratio against white and
 * against near-black cross over.
 */
export function readableOn(hex: string): string {
  // `#abc` is a legal colour and a per-product title may be stored as one, but
  // the channel reads below take fixed slices. Left short, `#c40` reads its
  // blue channel as "" -> NaN, every comparison against NaN is false, and the
  // function would answer "white" for even the palest colour. Expanding first
  // is what makes it total over the colours validation actually accepts.
  const full =
    hex.length === 4
      ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
      : hex;

  return readableOnFull(full);
}

function readableOnFull(hex: string): string {
  const channel = (pair: string) => {
    const value = parseInt(pair, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(hex.slice(1, 3)) +
    0.7152 * channel(hex.slice(3, 5)) +
    0.0722 * channel(hex.slice(5, 7));

  return luminance > 0.36 ? "#000000" : "#ffffff";
}

/**
 * One mode's custom properties.
 *
 * The muted tones and the tinted panel are `color-mix` expressions rather than
 * stored colours: the browser does the mixing, in oklab, which keeps a blend
 * perceptually even instead of the muddy midpoint sRGB gives -- and because
 * they reference the other properties, they follow whatever the shop changes
 * its background to later, with nothing to migrate.
 */
export function paletteVars(
  palette: ThemePalette,
  mode: ThemeMode,
): Record<string, string> {
  // How far a raised surface moves toward white. Light mode is nearly paper;
  // dark mode only lifts a card a little off its background.
  const raised = mode === "light" ? "45%" : "96%";
  const tint = mode === "light" ? "10%" : "28%";
  // How much ink is left in the two muted tones. On a dark page they need
  // more of it than on paper: 46% of a pale ink on black is under 3:1, and
  // the faint tone is used for real text (prices struck through, hints).
  const soft = mode === "light" ? "68%" : "78%";
  const faint = mode === "light" ? "46%" : "64%";

  // The depth shadows belong to the mode, not to the palette: the same card
  // needs a faint grey shadow on paper and a deep black one on near-black.
  // They are restated here because a forced light mode on a dark device would
  // otherwise keep globals.css's dark shadows under a white page.
  const lift =
    mode === "light"
      ? {
          "--lift-1": "0 1px 2px rgb(28 25 23 / 0.04), 0 2px 8px rgb(28 25 23 / 0.04)",
          "--lift-2": "0 2px 4px rgb(28 25 23 / 0.05), 0 8px 24px rgb(28 25 23 / 0.08)",
          "--lift-3": "0 4px 8px rgb(28 25 23 / 0.06), 0 20px 48px rgb(28 25 23 / 0.14)",
        }
      : {
          "--lift-1": "0 1px 2px rgb(0 0 0 / 0.5), 0 2px 8px rgb(0 0 0 / 0.3)",
          "--lift-2": "0 2px 4px rgb(0 0 0 / 0.5), 0 8px 24px rgb(0 0 0 / 0.45)",
          "--lift-3": "0 4px 8px rgb(0 0 0 / 0.5), 0 20px 48px rgb(0 0 0 / 0.6)",
        };

  return {
    ...lift,
    "--background": palette.background,
    "--foreground": palette.ink,
    "--surface": palette.surface,
    "--surface-raised": `color-mix(in oklab, ${palette.surface} ${raised}, #ffffff)`,
    "--border-subtle": palette.border,
    "--ink": palette.ink,
    "--ink-soft": `color-mix(in oklab, ${palette.ink} ${soft}, ${palette.background})`,
    "--ink-faint": `color-mix(in oklab, ${palette.ink} ${faint}, ${palette.background})`,
    "--accent": palette.accent,
    "--accent-soft": `color-mix(in oklab, ${palette.accent} ${tint}, ${palette.background})`,
    "--on-accent": readableOn(palette.accent),
    "--button": palette.button,
    "--button-ink": readableOn(palette.button),
  };
}

function declarations(vars: Record<string, string>): string {
  return Object.entries(vars)
    .map(([name, value]) => `${name}: ${value};`)
    .join(" ");
}

/**
 * The stylesheet the storefront shell writes into the page.
 *
 * It restates the same custom properties globals.css already defines, under
 * the same two selectors, so it only has to come later in the document to
 * win -- no `!important`, no specificity games -- and the admin, which does
 * not render it, keeps the built-in palette whatever the storefront is
 * wearing:
 *
 *   :root                                  the light palette
 *   @media (prefers-color-scheme: dark)    the dark one, on a dark device
 *
 * A forced scheme emits one palette and no media query at all, because the
 * device's preference is then none of the page's business. Nothing is set on
 * <html> for it: an attribute there would reach the admin as well, and the
 * admin follows the device on purpose.
 */
export function themeCss(theme: ThemeSettings): string {
  const shell =
    ` --ui-radius: ${RADIUS_SIZE[theme.radius]};` +
    ` --display-family: ${HEADING_FONTS[theme.headingFont].stack};`;

  const light = declarations(paletteVars(theme.light, "light"));
  const dark = declarations(paletteVars(theme.dark, "dark"));

  /*
   * `color-scheme` tells the browser which way round the page is, so native
   * scrollbars, form controls and the canvas behind a short page match the
   * palette. It has to be declared per branch rather than alongside the
   * colours, and the reason is a trap worth naming: a document that declares
   * `color-scheme: light` is saying it supports *only* light, and
   * `prefers-color-scheme: dark` then stops matching inside it. Putting it in
   * the base `:root` turned every dark-mode visitor's page white.
   *
   * So the following-the-device branch declares support for both, and only
   * the rules that have actually committed to one narrow it.
   */
  if (theme.scheme === "light") {
    return `:root { color-scheme: light; ${light}${shell} }`;
  }
  if (theme.scheme === "dark") {
    return `:root { color-scheme: dark; ${dark}${shell} }`;
  }

  return [
    `:root { color-scheme: light dark; ${light}${shell} }`,
    `@media (prefers-color-scheme: dark) { :root { color-scheme: dark; ${dark} } }`,
  ].join("\n");
}
