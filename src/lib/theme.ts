import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { TAGS } from "./cache-tags";
import { prisma } from "./prisma";
import {
  PALETTE_FIELDS,
  THEME_DEFAULTS,
  THEME_HEADING_FONTS,
  THEME_RADII,
  THEME_SCHEMES,
  type ThemePalette,
  type ThemePreset,
  type ThemeSettings,
} from "./theme-css";

/**
 * Where the storefront's theme is stored, and how it is read back.
 *
 * The shape, the derivations and the CSS live in theme-css.ts, which the
 * admin's live preview shares. This file is the database half: six colours
 * per mode, a corner size and a heading face, each its own settings row like
 * everything else an admin can change without a deploy.
 *
 * The admin itself is deliberately **not** themed. It is the screen you fix a
 * broken theme from, so it keeps its own neutral palette.
 */

export const THEME_KEYS = {
  light: {
    background: "theme.light.background",
    surface: "theme.light.surface",
    ink: "theme.light.ink",
    accent: "theme.light.accent",
    button: "theme.light.button",
    border: "theme.light.border",
  },
  dark: {
    background: "theme.dark.background",
    surface: "theme.dark.surface",
    ink: "theme.dark.ink",
    accent: "theme.dark.accent",
    button: "theme.dark.button",
    border: "theme.dark.border",
  },
  radius: "theme.radius",
  headingFont: "theme.headingFont",
  scheme: "theme.scheme",
} as const;

/** Every theme key, for a reader that wants the lot in one query. */
export function themeKeyList(): string[] {
  return [
    ...Object.values(THEME_KEYS.light),
    ...Object.values(THEME_KEYS.dark),
    THEME_KEYS.radius,
    THEME_KEYS.headingFont,
    THEME_KEYS.scheme,
  ];
}

// ------------------------------------------------------------------ presets

/**
 * Starting points, so nobody has to invent twelve colours to get going.
 *
 * Each one is a complete pair of palettes: a theme that looks considered in
 * light and falls apart in dark is not a theme, and the visitor picks which
 * of the two they see, not the shop.
 */
export const THEME_PRESETS: {
  id: string;
  name: string;
  theme: ThemePreset;
}[] = [
  { id: "print-pixel", name: "Print Pixel", theme: THEME_DEFAULTS },
  {
    id: "slate",
    name: "Slate & indigo",
    theme: {
      light: {
        background: "#ffffff",
        surface: "#f6f7f9",
        ink: "#15181d",
        accent: "#4338ca",
        button: "#1e293b",
        border: "#e2e5ea",
      },
      dark: {
        background: "#080a0d",
        surface: "#11151b",
        ink: "#f1f3f6",
        accent: "#a5b4fc",
        button: "#e2e8f0",
        border: "#232a33",
      },
      radius: "round",
      headingFont: "outfit",
    },
  },
  {
    id: "forest",
    name: "Forest & sand",
    theme: {
      light: {
        background: "#fdfcf8",
        surface: "#f3f1e7",
        ink: "#1b2420",
        accent: "#166534",
        button: "#1b2420",
        border: "#e0dccd",
      },
      dark: {
        background: "#0a0d0b",
        surface: "#121714",
        ink: "#eef1ec",
        accent: "#86efac",
        button: "#eef1ec",
        border: "#222a25",
      },
      radius: "soft",
      headingFont: "fraunces",
    },
  },
  {
    id: "mono",
    name: "Paper & ink",
    theme: {
      light: {
        background: "#ffffff",
        surface: "#f4f4f5",
        ink: "#09090b",
        accent: "#dc2626",
        button: "#09090b",
        border: "#e4e4e7",
      },
      dark: {
        background: "#09090b",
        surface: "#131316",
        ink: "#fafafa",
        accent: "#f87171",
        button: "#fafafa",
        border: "#27272a",
      },
      radius: "sharp",
      headingFont: "playfair",
    },
  },
];

export function presetById(id: string): ThemePreset | null {
  return THEME_PRESETS.find((preset) => preset.id === id)?.theme ?? null;
}

// ------------------------------------------------------------------ reading

function parseColor(raw: string | undefined, fallback: string): string {
  if (raw === undefined) return fallback;

  let value: unknown = raw;
  try {
    value = JSON.parse(raw);
  } catch {
    // A hand-edited row: take it as written.
  }

  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)
    ? value.toLowerCase()
    : fallback;
}

function parseChoice<T extends string>(
  raw: string | undefined,
  allowed: readonly T[],
  fallback: T,
): T {
  if (raw === undefined) return fallback;

  let value: unknown = raw;
  try {
    value = JSON.parse(raw);
  } catch {
    value = raw;
  }

  return allowed.includes(value as T) ? (value as T) : fallback;
}

/**
 * Cached under its own tag rather than "settings": the shell on every
 * storefront route reads it, and changing a colour should not have to throw
 * the catalogue away.
 */
export async function getTheme(): Promise<ThemeSettings> {
  "use cache";
  cacheTag(TAGS.theme);
  cacheLife("hours");

  const rows = await prisma.setting.findMany({
    where: { key: { in: themeKeyList() } },
    select: { key: true, value: true },
  });
  const byKey = new Map(rows.map((row) => [row.key, row.value]));

  const palette = (mode: "light" | "dark"): ThemePalette => {
    const keys = THEME_KEYS[mode];
    const defaults = THEME_DEFAULTS[mode];
    return {
      background: parseColor(byKey.get(keys.background), defaults.background),
      surface: parseColor(byKey.get(keys.surface), defaults.surface),
      ink: parseColor(byKey.get(keys.ink), defaults.ink),
      accent: parseColor(byKey.get(keys.accent), defaults.accent),
      button: parseColor(byKey.get(keys.button), defaults.button),
      border: parseColor(byKey.get(keys.border), defaults.border),
    };
  };

  return {
    light: palette("light"),
    dark: palette("dark"),
    radius: parseChoice(
      byKey.get(THEME_KEYS.radius),
      THEME_RADII,
      THEME_DEFAULTS.radius,
    ),
    headingFont: parseChoice(
      byKey.get(THEME_KEYS.headingFont),
      THEME_HEADING_FONTS,
      THEME_DEFAULTS.headingFont,
    ),
    scheme: parseChoice(
      byKey.get(THEME_KEYS.scheme),
      THEME_SCHEMES,
      THEME_DEFAULTS.scheme,
    ),
  };
}

/** Flattens a theme into the rows writeSettings() takes. */
export function themeValues(theme: ThemeSettings): Record<string, unknown> {
  const values: Record<string, unknown> = {
    [THEME_KEYS.radius]: theme.radius,
    [THEME_KEYS.headingFont]: theme.headingFont,
    [THEME_KEYS.scheme]: theme.scheme,
  };

  for (const mode of ["light", "dark"] as const) {
    for (const { key } of PALETTE_FIELDS) {
      values[THEME_KEYS[mode][key]] = theme[mode][key];
    }
  }

  return values;
}
