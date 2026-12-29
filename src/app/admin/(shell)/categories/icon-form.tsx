"use client";

import { useActionState } from "react";
import { FormMessage, inputClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";

/** One-field upload for a category's home-page icon. */
export function CategoryIconForm({
  action,
  hasIcon,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  hasIcon: boolean;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="space-y-2">
      <FormMessage ok={state.ok} message={state.message} />
      <input
        name="icon"
        type="file"
        required
        aria-label="Category icon"
        accept="image/jpeg,image/png,image/webp,image/avif"
        className={inputClass}
      />
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        {hasIcon
          ? "Replaces the current icon."
          : "Square images work best; it is shown in a circle."}
      </p>
      <SubmitButton variant="secondary" pendingLabel="Uploading...">
        {hasIcon ? "Replace icon" : "Upload icon"}
      </SubmitButton>
    </form>
  );
}
