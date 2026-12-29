"use client";

import { useActionState } from "react";
import { Field, FormMessage, inputClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";

/**
 * Its own form, separate from the copy: submitting them together would mean
 * re-uploading the image on every wording change.
 *
 * It goes through useActionState rather than being a plain form action because
 * an upload has failure modes worth reporting back ("that file is not an
 * image", "too large") instead of silently doing nothing.
 */
export function PromoImageForm({
  action,
  hasImage,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  hasImage: boolean;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex-1 space-y-2">
      <FormMessage ok={state.ok} message={state.message} />

      <Field
        label="Block image"
        htmlFor="promo-image"
        hint={
          hasImage
            ? "Uploading replaces the current image and deletes the old file."
            : "Landscape images work best (about 4:3). JPEG, PNG, WebP or AVIF, up to 8MB."
        }
      >
        <input
          id="promo-image"
          name="image"
          type="file"
          required
          accept="image/jpeg,image/png,image/webp,image/avif"
          className={inputClass}
        />
      </Field>

      <SubmitButton variant="secondary" pendingLabel="Uploading...">
        Upload image
      </SubmitButton>
    </form>
  );
}
