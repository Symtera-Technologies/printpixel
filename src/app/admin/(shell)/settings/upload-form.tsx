"use client";

import { useActionState } from "react";
import { FormMessage, inputClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";

/**
 * Upload or replace one of the shop's images -- the logo, the favicon.
 *
 * Each gets its own form, because a file input cannot be given a value: folded
 * into the settings form, the logo would have to be re-picked every time
 * somebody changed the phone number.
 */
export function ImageUploadForm({
  action,
  name,
  label,
  hint,
  submitLabel,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  /** The form field the action reads, e.g. "logo". */
  name: string;
  label: string;
  hint: string;
  submitLabel: string;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="space-y-2">
      <FormMessage ok={state.ok} message={state.message} />
      <input
        name={name}
        type="file"
        required
        aria-label={label}
        // Everything sharp can open and the upload layer already allows. No
        // .ico: it is the one icon format the pipeline cannot read, and every
        // browser still shipping takes a webp favicon instead.
        accept="image/jpeg,image/png,image/webp,image/avif"
        className={inputClass}
      />
      <p className="text-xs text-zinc-500 dark:text-zinc-400">{hint}</p>
      <SubmitButton variant="secondary" pendingLabel="Uploading...">
        {submitLabel}
      </SubmitButton>
    </form>
  );
}
