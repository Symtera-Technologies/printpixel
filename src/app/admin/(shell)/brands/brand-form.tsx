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

export type BrandFormValues = {
  name: string;
  slug: string;
  description: string;
  website: string;
  isActive: boolean;
  position: number;
};

export function BrandForm({
  action,
  initial,
  submitLabel,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  initial?: Partial<BrandFormValues>;
  submitLabel: string;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormMessage ok={state.ok} message={state.message} />

      <Field label="Name" htmlFor="name" error={state.errors?.name}>
        <input
          id="name"
          name="name"
          required
          maxLength={120}
          defaultValue={initial?.name ?? ""}
          className={inputClass}
        />
      </Field>

      <Field
        label="Slug"
        htmlFor="slug"
        error={state.errors?.slug}
        hint="The /brand/… URL. Leave blank to generate one from the name."
      >
        <input
          id="slug"
          name="slug"
          defaultValue={initial?.slug ?? ""}
          className={inputClass}
        />
      </Field>

      <Field
        label="Description"
        htmlFor="description"
        error={state.errors?.description}
        hint="Shown on the brand page, and used as its search description."
      >
        <textarea
          id="description"
          name="description"
          rows={3}
          maxLength={2000}
          defaultValue={initial?.description ?? ""}
          className={inputClass}
        />
      </Field>

      <Field
        label="Website"
        htmlFor="website"
        error={state.errors?.website}
        hint="Optional. Linked from the brand page, with nofollow."
      >
        <input
          id="website"
          name="website"
          type="url"
          inputMode="url"
          placeholder="https://"
          maxLength={300}
          defaultValue={initial?.website ?? ""}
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
            <span className={labelClass}>Visible on the storefront</span>
          </label>
        </div>
      </div>

      <div className="flex gap-2">
        <SubmitButton pendingLabel="Saving...">{submitLabel}</SubmitButton>
      </div>
    </form>
  );
}

/** One-field upload for a brand's logo. */
export function BrandLogoForm({
  action,
  hasLogo,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  hasLogo: boolean;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="space-y-2">
      <FormMessage ok={state.ok} message={state.message} />
      <input
        name="logo"
        type="file"
        required
        aria-label="Brand logo"
        accept="image/jpeg,image/png,image/webp,image/avif"
        className={inputClass}
      />
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        {hasLogo
          ? "Replaces the current logo."
          : "Drawn inside a square, so a mark on a plain background works best."}
      </p>
      <SubmitButton variant="secondary" pendingLabel="Uploading...">
        {hasLogo ? "Replace logo" : "Upload logo"}
      </SubmitButton>
    </form>
  );
}
