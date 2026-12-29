"use server";

import { updateTag } from "next/cache";
import { requireOwner } from "@/lib/auth";
import { recordActivity } from "@/lib/activity";
import { TAGS } from "@/lib/cache-tags";
import { writeSettings } from "@/lib/settings";
import { getTheme, presetById, THEME_PRESETS, themeValues } from "@/lib/theme";
import { PALETTE_FIELDS, THEME_DEFAULTS } from "@/lib/theme-css";
import { ThemeSchema, fieldErrors } from "@/lib/validation";
import { failed, succeeded, type ActionState } from "@/lib/action-state";

/**
 * The storefront's palette.
 *
 * Owner-only, like the rest of the settings: a colour is not destructive, but
 * an unreadable storefront is as good as a closed one, and the people who can
 * change what the shop *is* are the owners.
 *
 * Every write invalidates the theme tag rather than the settings tag. The
 * shell on every storefront route reads the theme, so this has to reach the
 * whole site -- but the catalogue, which is far more expensive to rebuild,
 * has nothing to do with what colour the buttons are.
 */

/** Reads one mode's six colours out of the posted form. */
function palette(formData: FormData, mode: "light" | "dark") {
  const values: Record<string, string> = {};
  for (const { key } of PALETTE_FIELDS) {
    values[key] = String(formData.get(`${mode}.${key}`) ?? "");
  }
  return values;
}

export async function saveThemeAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireOwner();

  const parsed = ThemeSchema.safeParse({
    light: palette(formData, "light"),
    dark: palette(formData, "dark"),
    radius: String(formData.get("radius") ?? ""),
    headingFont: String(formData.get("headingFont") ?? ""),
    scheme: String(formData.get("scheme") ?? ""),
  });

  if (!parsed.success) {
    return failed("Check the highlighted colours.", fieldErrors(parsed.error));
  }

  await writeSettings(themeValues(parsed.data));
  updateTag(TAGS.theme);

  await recordActivity({
    actor: admin,
    entity: "storefront",
    entityId: "theme",
    message: `Edited the storefront theme by hand: ${parsed.data.headingFont} headings, ${parsed.data.radius} corners, ${parsed.data.scheme} scheme.`,
  });

  return succeeded("Theme saved. The storefront is wearing it now.");
}

export async function applyPresetAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireOwner();

  const id = String(formData.get("preset") ?? "");
  const theme = presetById(id);
  if (!theme) return failed("That is not one of the presets.");

  // A preset is twelve colours, a corner size and a heading face. Whether
  // the shop follows the visitor's device or forces one palette is a
  // separate decision, so it is carried over rather than reset.
  const current = await getTheme();

  await writeSettings(themeValues({ ...theme, scheme: current.scheme }));
  updateTag(TAGS.theme);

  const name = THEME_PRESETS.find((preset) => preset.id === id)?.name ?? id;
  await recordActivity({
    actor: admin,
    entity: "storefront",
    entityId: "theme",
    message: `Applied the "${name}" palette to the storefront.`,
  });

  return succeeded(`Applied "${name}". Edit any of it below.`);
}

/**
 * Back to the palette in globals.css.
 *
 * Its own action rather than a preset with a nicer name: this is the one that
 * has to work when somebody has made the storefront unreadable, so it writes
 * the built-in defaults instead of looking anything up.
 */
export async function resetThemeAction(): Promise<void> {
  const admin = await requireOwner();

  await writeSettings(themeValues(THEME_DEFAULTS));
  updateTag(TAGS.theme);

  await recordActivity({
    actor: admin,
    entity: "storefront",
    entityId: "theme",
    message: "Reset the storefront theme to the built-in palette.",
  });
}
