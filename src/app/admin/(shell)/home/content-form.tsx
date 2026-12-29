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
import type { HomeConfig } from "@/lib/home";

/**
 * The split image/text block plus the three section headings. One form, because
 * they are all "the words on the home page" and saving them together means the
 * page never shows a new heading above old copy.
 */
export function HomeContentForm({
  action,
  config,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  config: HomeConfig;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormMessage ok={state.ok} message={state.message} />

      <Field
        label="Block title"
        htmlFor="promoTitle"
        error={state.errors?.promoTitle}
      >
        <input
          id="promoTitle"
          name="promoTitle"
          required
          maxLength={160}
          defaultValue={config.promo.title}
          className={inputClass}
        />
      </Field>

      <Field
        label="Block text"
        htmlFor="promoBody"
        error={state.errors?.promoBody}
      >
        <textarea
          id="promoBody"
          name="promoBody"
          rows={4}
          required
          maxLength={1200}
          defaultValue={config.promo.body}
          className={inputClass}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Button label"
          htmlFor="promoCtaLabel"
          error={state.errors?.promoCtaLabel}
          hint="Leave blank to hide the button."
        >
          <input
            id="promoCtaLabel"
            name="promoCtaLabel"
            maxLength={60}
            defaultValue={config.promo.ctaLabel}
            className={inputClass}
          />
        </Field>

        <Field
          label="Button link"
          htmlFor="promoCtaHref"
          error={state.errors?.promoCtaHref}
          hint="A path on this site, e.g. /products or /category/footwear."
        >
          <input
            id="promoCtaHref"
            name="promoCtaHref"
            maxLength={300}
            defaultValue={config.promo.ctaHref}
            className={inputClass}
          />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Image description"
          htmlFor="promoImageAlt"
          error={state.errors?.promoImageAlt}
          hint="Read aloud by screen readers."
        >
          <input
            id="promoImageAlt"
            name="promoImageAlt"
            maxLength={200}
            defaultValue={config.promo.imageAlt}
            className={inputClass}
          />
        </Field>

        <Field
          label="Image side"
          htmlFor="promoImageSide"
          error={state.errors?.promoImageSide}
        >
          <select
            id="promoImageSide"
            name="promoImageSide"
            defaultValue={config.promo.imageSide}
            className={inputClass}
          >
            <option value="left">Image left, text right</option>
            <option value="right">Text left, image right</option>
          </select>
        </Field>
      </div>

      <fieldset className="mt-2 grid gap-4 border-t border-zinc-200 pt-4 sm:grid-cols-3 dark:border-zinc-800">
        <legend className={labelClass}>Section headings</legend>

        <Field
          label="Featured"
          htmlFor="featuredTitle"
          error={state.errors?.featuredTitle}
        >
          <input
            id="featuredTitle"
            name="featuredTitle"
            required
            maxLength={120}
            defaultValue={config.featuredTitle}
            className={inputClass}
          />
        </Field>

        <Field
          label="Offers"
          htmlFor="offersTitle"
          error={state.errors?.offersTitle}
        >
          <input
            id="offersTitle"
            name="offersTitle"
            required
            maxLength={120}
            defaultValue={config.offersTitle}
            className={inputClass}
          />
        </Field>

        <Field
          label="Testimonials"
          htmlFor="testimonialsTitle"
          error={state.errors?.testimonialsTitle}
        >
          <input
            id="testimonialsTitle"
            name="testimonialsTitle"
            required
            maxLength={120}
            defaultValue={config.testimonialsTitle}
            className={inputClass}
          />
        </Field>
      </fieldset>

      <div>
        <SubmitButton pendingLabel="Saving...">Save content</SubmitButton>
      </div>
    </form>
  );
}
