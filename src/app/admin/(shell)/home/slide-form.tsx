"use client";

import { useActionState } from "react";
import {
  Field,
  FormMessage,
  inputClass,
  labelClass,
} from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";

export type SlideValues = {
  headline: string;
  subheadline: string;
  ctaLabel: string;
  ctaHref: string;
  imageAlt: string;
  position: number;
  isActive: boolean;
  showText: boolean;
};

/**
 * Add or edit one hero slide. The image input is part of the same form, so a
 * slide and its banner are one submission; leaving it empty when editing keeps
 * the existing image rather than clearing it.
 */
export function SlideForm({
  action,
  initial,
  submitLabel,
  hasImage = false,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  initial?: Partial<SlideValues>;
  submitLabel: string;
  hasImage?: boolean;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormMessage ok={state.ok} message={state.message} />

      <Field label="Headline" htmlFor="headline" error={state.errors?.headline}>
        <input
          id="headline"
          name="headline"
          required
          maxLength={120}
          defaultValue={initial?.headline ?? ""}
          className={inputClass}
        />
      </Field>

      <Field
        label="Subheadline"
        htmlFor="subheadline"
        error={state.errors?.subheadline}
      >
        <textarea
          id="subheadline"
          name="subheadline"
          rows={2}
          maxLength={500}
          defaultValue={initial?.subheadline ?? ""}
          className={inputClass}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Button label"
          htmlFor="ctaLabel"
          error={state.errors?.ctaLabel}
          hint="Leave blank to hide the button."
        >
          <input
            id="ctaLabel"
            name="ctaLabel"
            maxLength={60}
            defaultValue={initial?.ctaLabel ?? ""}
            className={inputClass}
          />
        </Field>

        <Field
          label="Button link"
          htmlFor="ctaHref"
          error={state.errors?.ctaHref}
          hint="A path on this site, e.g. /sale."
        >
          <input
            id="ctaHref"
            name="ctaHref"
            maxLength={300}
            defaultValue={initial?.ctaHref ?? ""}
            className={inputClass}
          />
        </Field>
      </div>

      <Field
        label="Banner image"
        htmlFor="image"
        error={state.errors?.image}
        hint={
          hasImage
            ? "Choosing a file replaces the current banner. Wide images work best (about 21:9)."
            : "Wide images work best (about 21:9). JPEG, PNG, WebP or AVIF, up to 8MB."
        }
      >
        <input
          id="image"
          name="image"
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif"
          className={inputClass}
        />
      </Field>

      <Field
        label="Image description"
        htmlFor="imageAlt"
        error={state.errors?.imageAlt}
        hint="Read aloud by screen readers. Leave blank if the image is decorative."
      >
        <input
          id="imageAlt"
          name="imageAlt"
          maxLength={200}
          defaultValue={initial?.imageAlt ?? ""}
          className={inputClass}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Position"
          htmlFor="position"
          error={state.errors?.position}
          hint="Lower numbers appear first."
        >
          <input
            id="position"
            name="position"
            type="number"
            min={0}
            defaultValue={initial?.position ?? 0}
            className={inputClass}
          />
        </Field>

        <div className="flex items-end">
          <label className="flex items-center gap-2">
            <input
              name="isActive"
              type="checkbox"
              defaultChecked={initial?.isActive ?? true}
              className="size-4 rounded border-zinc-300 dark:border-zinc-700"
            />
            <span className={labelClass}>Show in the slider</span>
          </label>
        </div>
      </div>

      {/*
       * Off for artwork that already carries its own wording. The headline is
       * still required with this unchecked -- it names the slide in this admin
       * and in the carousel's own controls, where a screen reader announces
       * "Show slide 2: ..." -- it simply is not drawn over the image.
       */}
      <label className="flex items-start gap-2">
        <input
          name="showText"
          type="checkbox"
          defaultChecked={initial?.showText ?? true}
          className="mt-0.5 size-4 rounded border-zinc-300 dark:border-zinc-700"
        />
        <span>
          <span className={labelClass}>Show the text over this image</span>
          <span className="block text-xs text-zinc-500 dark:text-zinc-400">
            Turn this off when the banner already has text on it. The dark
            shading behind the headline goes with it, so the image shows at
            full strength. A button link still makes the whole banner clickable.
          </span>
        </span>
      </label>

      <div>
        <SubmitButton pendingLabel="Saving...">{submitLabel}</SubmitButton>
      </div>
    </form>
  );
}
