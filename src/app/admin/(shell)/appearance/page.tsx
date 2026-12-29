import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { isOwner, requireAdmin } from "@/lib/auth";
import { ALL_HEADING_FONT_CLASSES } from "@/lib/fonts";
import { getSettings } from "@/lib/settings";
import { getTheme, THEME_PRESETS } from "@/lib/theme";
import { Card } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { OwnerOnly } from "@/components/ui/owner-only";
import { PresetPicker, ThemeForm } from "./theme-form";
import { applyPresetAction, resetThemeAction, saveThemeAction } from "./actions";

export const metadata: Metadata = { title: "Appearance" };

/**
 * What the storefront looks like: six colours per mode, how round the corners
 * are, and which face the headings are set in.
 *
 * Only the storefront. This screen is where a shop digs itself out of an
 * unreadable palette, so the admin keeps its own neutral colours no matter
 * what is saved here -- and "Back to the defaults" at the bottom works even
 * if every colour above has been set to the same black.
 */
export default function AppearancePage() {
  return (
    /*
     * The one screen that mounts every display face. A shop's own pages mount
     * only the face it chose -- see lib/fonts.ts -- but a picker has to be
     * able to draw all of them, so the variables live on this wrapper and the
     * downloads stay on this page.
     */
    <div
      className={`mx-auto flex max-w-4xl flex-col gap-6 ${ALL_HEADING_FONT_CLASSES}`}
    >
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          Appearance
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          The storefront&apos;s colours, corners and headings. Saved as
          settings, so a change is live on the next page load --{" "}
          <Link href="/" className="underline underline-offset-2">
            have a look
          </Link>
          .
        </p>
      </header>

      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <AppearanceBody />
      </Suspense>
    </div>
  );
}

async function AppearanceBody() {
  await requireAdmin();
  if (!(await isOwner()))
    return <OwnerOnly what="Changing how the storefront looks" />;

  const [theme, settings] = await Promise.all([getTheme(), getSettings()]);

  // Four dots each: enough to tell the palettes apart at a glance without
  // pretending to be a preview of the whole thing.
  const presets = THEME_PRESETS.map((preset) => ({
    id: preset.id,
    name: preset.name,
    swatches: [
      preset.theme.light.background,
      preset.theme.light.ink,
      preset.theme.light.accent,
      preset.theme.light.button,
    ],
  }));

  return (
    <>
      <Card
        title="Start from a palette"
        description="Each one sets both modes, the corners and the headings. Everything stays editable afterwards."
      >
        <PresetPicker action={applyPresetAction} presets={presets} />
      </Card>

      <Card
        title="Colours"
        description="Six per mode. The quieter text tones, the raised card surface and the tinted notice panel are mixed from these, so they follow whatever you pick."
      >
        <ThemeForm
          action={saveThemeAction}
          initial={theme}
          storeName={settings.name}
        />
      </Card>

      <Card
        title="Start again"
        description="Puts back the palette the shop shipped with, in both modes."
      >
        <form action={resetThemeAction}>
          <SubmitButton
            variant="danger"
            pendingLabel="Restoring..."
            confirm="Put the original theme back? Anything you have set here is replaced."
          >
            Back to the defaults
          </SubmitButton>
        </form>
      </Card>

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        The admin is deliberately left out of this. It is the screen you fix a
        broken theme from, so it keeps its own colours whatever the shop is
        wearing.
      </p>
    </>
  );
}
