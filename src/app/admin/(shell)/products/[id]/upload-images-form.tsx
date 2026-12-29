"use client";

import { useActionState } from "react";
import { Field, FormMessage, inputClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";

export function UploadImagesForm({
  action,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <FormMessage ok={state.ok} message={state.message} />

      <Field
        label="Add images"
        htmlFor="images"
        hint="JPEG, PNG, WebP or AVIF, up to 8MB each and 30MB a batch. Converted to WebP on upload."
      >
        <input
          id="images"
          name="images"
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/avif"
          required
          className={inputClass}
        />
      </Field>

      <div>
        <SubmitButton variant="secondary" pendingLabel="Uploading...">
          Upload
        </SubmitButton>
      </div>
    </form>
  );
}
