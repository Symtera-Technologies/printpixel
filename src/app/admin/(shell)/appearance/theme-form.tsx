"use client";

import { useActionState, useState, type CSSProperties } from "react";
import { FormMessage, inputClass, labelClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";
import {
  HEADING_FONTS,
  PALETTE_FIELDS,
  RADIUS_LABEL,
  RADIUS_SIZE,
  SCHEME_LABEL,
  THEME_HEADING_FONTS,
  THEME_RADII,
  THEME_SCHEMES,
  paletteVars,
  type ThemeMode,
  type ThemePalette,
  type ThemeSettings,
} from "@/lib/theme-css";

/**
 * The storefront's palette, with a preview that updates as you drag.
 *
 * The preview is not a drawing of the storefront: it sets the real custom
 * properties on a wrapper and renders real components' classes inside it, so
 * what moves on this screen is the same cascade the shop runs on. The
 * derived tones -- the muted text, the tinted notice, the readable colour on
 * a button -- come from the same `paletteVars()` the server writes into the
 * page, which is why the two cannot drift.
 *
 * With JavaScript off the inputs still carry their stored values and the form
 * still posts, so the screen works; the preview simply shows what is saved
 * rather than what is being dragged.
 */
export function ThemeForm({
  action,
  initial,
  storeName,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  initial: ThemeSettings;
  storeName: string;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);
  const [draft, setDraft] = useState<ThemeSettings>(initial);

  const setColor = (mode: ThemeMode, key: keyof ThemePalette, value: string) =>
    setDraft((current) => ({
      ...current,
      [mode]: { ...current[mode], [key]: value },
    }));

  return (
    <div className="space-y-6">
      <form action={formAction} className="space-y-6">
        <FormMessage ok={state.ok} message={state.message} />

        <div className="grid gap-6 lg:grid-cols-2">
          {(["light", "dark"] as const).map((mode) => (
            <fieldset
              key={mode}
              className="space-y-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
            >
              <legend className="px-1 text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                {mode === "light" ? "Light mode" : "Dark mode"}
              </legend>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {mode === "light"
                  ? "What most visitors see."
                  : "What a visitor whose device is set to dark sees. They choose, not the shop."}
              </p>

              {PALETTE_FIELDS.map((field) => (
                <div key={field.key} className="flex items-center gap-3">
                  <input
                    id={`${mode}.${field.key}`}
                    name={`${mode}.${field.key}`}
                    type="color"
                    value={draft[mode][field.key]}
                    onChange={(event) =>
                      setColor(mode, field.key, event.target.value)
                    }
                    className="size-9 shrink-0 cursor-pointer rounded-md border border-zinc-300 bg-transparent dark:border-zinc-700"
                  />
                  <div className="min-w-0 flex-1">
                    <label
                      htmlFor={`${mode}.${field.key}`}
                      className={labelClass}
                    >
                      {field.label}
                    </label>
                    <p className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                      {draft[mode][field.key]} -- {field.hint}
                    </p>
                  </div>
                </div>
              ))}

              {/* One error line per mode: six pickers each with their own
                  message would be six lines saying the same thing. */}
              {PALETTE_FIELDS.some(
                (field) => state.errors?.[`${mode}.${field.key}`],
              ) ? (
                <p className="text-xs text-red-600 dark:text-red-400">
                  One of these is not a colour this form can store.
                </p>
              ) : null}
            </fieldset>
          ))}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label className={labelClass} htmlFor="radius">
              Corners
            </label>
            <select
              id="radius"
              name="radius"
              value={draft.radius}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  radius: event.target
                    .value as (typeof THEME_RADII)[number],
                }))
              }
              className={inputClass}
            >
              {THEME_RADII.map((radius) => (
                <option key={radius} value={radius}>
                  {RADIUS_LABEL[radius]}
                </option>
              ))}
            </select>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Every corner on the storefront is a multiple of this. Pills stay
              pills.
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <label className={labelClass} htmlFor="headingFont">
              Headings
            </label>
            <select
              id="headingFont"
              name="headingFont"
              value={draft.headingFont}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  headingFont: event.target
                    .value as (typeof THEME_HEADING_FONTS)[number],
                }))
              }
              className={inputClass}
            >
              {THEME_HEADING_FONTS.map((font) => (
                <option
                  key={font}
                  value={font}
                  // Honoured by Firefox and by Chrome on some platforms, and
                  // harmlessly ignored by the rest; the sample below is what
                  // actually guarantees you can see the face before choosing.
                  style={{ fontFamily: HEADING_FONTS[font].stack }}
                >
                  {HEADING_FONTS[font].label}
                </option>
              ))}
            </select>

            {/* The chosen face at a size worth judging it at. The previews
                further down show it in context; this is for reading the
                letterforms. */}
            <p
              className="truncate text-2xl leading-tight text-zinc-900 dark:text-zinc-50"
              style={{ fontFamily: HEADING_FONTS[draft.headingFont].stack }}
            >
              {storeName}
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {HEADING_FONTS[draft.headingFont].note} Body text stays the sans
              either way, and a visitor only ever downloads the one face you
              pick here.
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className={labelClass} htmlFor="scheme">
            Which palette visitors see
          </label>
          <select
            id="scheme"
            name="scheme"
            value={draft.scheme}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                scheme: event.target
                  .value as (typeof THEME_SCHEMES)[number],
              }))
            }
            className={inputClass}
          >
            {THEME_SCHEMES.map((scheme) => (
              <option key={scheme} value={scheme}>
                {SCHEME_LABEL[scheme]}
              </option>
            ))}
          </select>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Following the device is the usual choice, and it puts a switch in
            the storefront header so a visitor can override it. Forcing one
            palette removes the switch -- and is also how you look at the
            light theme on a laptop that is set to dark.
          </p>
        </div>

        <SubmitButton pendingLabel="Saving...">Save theme</SubmitButton>
      </form>

      <div className="grid gap-4 lg:grid-cols-2">
        <Preview theme={draft} mode="light" storeName={storeName} />
        <Preview theme={draft} mode="dark" storeName={storeName} />
      </div>
    </div>
  );
}

/**
 * The presets, as one form with a button per palette.
 *
 * A button rather than a link so the choice is a POST that writes, and
 * `name="preset"` so which button was pressed is the whole payload -- no
 * hidden fields, and it works with scripting off.
 */
export function PresetPicker({
  action,
  presets,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  presets: { id: string; name: string; swatches: string[] }[];
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="space-y-3">
      <FormMessage ok={state.ok} message={state.message} />

      <div className="flex flex-wrap gap-2">
        {presets.map((preset) => (
          <button
            key={preset.id}
            type="submit"
            name="preset"
            value={preset.id}
            className="inline-flex items-center gap-2 rounded-full border border-zinc-300 px-3 py-1.5 text-sm text-zinc-700 transition-colors hover:border-zinc-900 hover:text-zinc-900 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-zinc-400 dark:hover:text-zinc-100"
          >
            <span className="flex" aria-hidden="true">
              {preset.swatches.map((colour, index) => (
                <span
                  // By position: a palette may use one colour twice (a paper
                  // surface and a paper button), and two dots keyed by the
                  // same colour collapse into one.
                  key={index}
                  style={{ background: colour }}
                  className="size-3.5 rounded-full border border-white/40 not-first:-ml-1 dark:border-black/40"
                />
              ))}
            </span>
            {preset.name}
          </button>
        ))}
      </div>
    </form>
  );
}

/**
 * A corner of the storefront, rendered with the storefront's own class names.
 *
 * Both modes are shown side by side rather than following the admin's own
 * colour scheme: a shop owner on a light laptop still has to be able to see
 * what their night-time visitors get.
 */
function Preview({
  theme,
  mode,
  storeName,
}: {
  theme: ThemeSettings;
  mode: ThemeMode;
  storeName: string;
}) {
  const style = {
    ...paletteVars(theme[mode], mode),
    "--ui-radius": RADIUS_SIZE[theme.radius],
    "--display-family": HEADING_FONTS[theme.headingFont].stack,
  } as CSSProperties;

  return (
    <div className="space-y-2">
      <p className="text-xs font-medium uppercase tracking-[0.12em] text-zinc-500 dark:text-zinc-400">
        {mode === "light" ? "Light" : "Dark"}
      </p>

      <div
        style={style}
        className="overflow-hidden rounded-xl border border-zinc-200 bg-background text-ink dark:border-zinc-800"
      >
        <header className="flex items-center justify-between border-b border-border-subtle px-4 py-3">
          <span className="font-display text-lg tracking-tight text-ink">
            {storeName}
          </span>
          <span className="rounded-full bg-button px-3 py-1 text-xs font-medium text-button-ink">
            Cart
          </span>
        </header>

        <div className="space-y-3 p-4">
          <div className="flex gap-3">
            <div className="flex w-24 shrink-0 flex-col overflow-hidden rounded-2xl border border-border-subtle bg-surface-raised">
              <div className="relative aspect-4/5 bg-surface">
                <span className="absolute left-1.5 top-1.5 rounded-full bg-accent px-1.5 py-0.5 text-[9px] font-semibold text-on-accent">
                  -20%
                </span>
              </div>
              <div className="p-2">
                <p className="text-[9px] uppercase tracking-[0.12em] text-ink-faint">
                  Apparel
                </p>
                <p className="truncate text-[11px] font-medium text-ink">
                  Merino Crew Knit
                </p>
                <p className="text-[11px] text-ink">$94.00</p>
              </div>
            </div>

            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <p className="font-display text-xl leading-tight text-ink">
                Built to be worn
              </p>
              <p className="text-xs text-ink-soft">
                Body copy sits at this weight, and the quieter line below it is
                mixed from the same text colour.
              </p>
              <p className="text-[11px] text-ink-faint">
                In stock -- ships tomorrow
              </p>
              <span className="w-fit rounded-full bg-button px-4 py-2 text-xs font-medium text-button-ink">
                Add to cart
              </span>
            </div>
          </div>

          <p className="rounded-xl bg-accent-soft px-3 py-2 text-xs text-accent">
            Added to your cart. The notice panel is a tint of the accent.
          </p>

          <div className="flex items-center gap-2">
            <span className="rounded-lg border border-border-subtle px-2.5 py-1 text-xs text-ink-soft">
              Small
            </span>
            <span className="rounded-lg border border-button bg-button px-2.5 py-1 text-xs font-medium text-button-ink">
              Medium
            </span>
            <span className="rounded-lg border border-dashed border-border-subtle px-2.5 py-1 text-xs text-ink-faint line-through">
              Large
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
