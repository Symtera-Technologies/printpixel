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

export type CategoryFormValues = {
  name: string;
  slug: string;
  description: string;
  isActive: boolean;
  position: number;
};

export function CategoryForm({
  action,
  initial,
  submitLabel,
}: {
  action: (
    previous: ActionState,
    formData: FormData,
  ) => Promise<ActionState>;
  initial?: Partial<CategoryFormValues>;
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
        hint="Leave blank to generate one from the name."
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
