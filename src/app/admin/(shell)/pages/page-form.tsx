"use client";

import { useActionState } from "react";
import {
  Field,
  FormMessage,
  inputClass,
  labelClass,
} from "@/components/ui/form";
import { RichTextField } from "@/components/admin/rich-text-field";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";

export type PageFormValues = {
  title: string;
  slug: string;
  body: string;
  seoTitle: string;
  seoDesc: string;
  isPublished: boolean;
};

export function PageForm({
  action,
  initial,
  submitLabel,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  initial?: Partial<PageFormValues>;
  submitLabel: string;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormMessage ok={state.ok} message={state.message} />

      <Field label="Title" htmlFor="title" error={state.errors?.title}>
        <input
          id="title"
          name="title"
          required
          maxLength={200}
          defaultValue={initial?.title ?? ""}
          className={inputClass}
        />
      </Field>

      <Field
        label="Slug"
        htmlFor="slug"
        error={state.errors?.slug}
        hint="The URL is /p/slug. Leave blank to generate one from the title."
      >
        <input
          id="slug"
          name="slug"
          defaultValue={initial?.slug ?? ""}
          className={inputClass}
        />
      </Field>

      {/* The same editor as a product description: page bodies are sanitised
          HTML, and a textarea would show the owner raw tags. */}
      <RichTextField
        label="Body"
        name="body"
        rows={14}
        defaultValue={initial?.body ?? ""}
        error={state.errors?.body}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="SEO title"
          htmlFor="seoTitle"
          error={state.errors?.seoTitle}
          hint="Optional. Falls back to the title."
        >
          <input
            id="seoTitle"
            name="seoTitle"
            maxLength={200}
            defaultValue={initial?.seoTitle ?? ""}
            className={inputClass}
          />
        </Field>

        <Field
          label="SEO description"
          htmlFor="seoDesc"
          error={state.errors?.seoDesc}
          hint="Optional. Shown in search results."
        >
          <input
            id="seoDesc"
            name="seoDesc"
            maxLength={500}
            defaultValue={initial?.seoDesc ?? ""}
            className={inputClass}
          />
        </Field>
      </div>

      <label className="flex items-center gap-2">
        <input
          name="isPublished"
          type="checkbox"
          defaultChecked={initial?.isPublished ?? false}
          className="size-4 rounded border-zinc-300 dark:border-zinc-700"
        />
        <span className={labelClass}>
          Published (live at /p/slug and linked in the footer)
        </span>
      </label>

      <div className="flex gap-2">
        <SubmitButton pendingLabel="Saving...">{submitLabel}</SubmitButton>
      </div>
    </form>
  );
}
