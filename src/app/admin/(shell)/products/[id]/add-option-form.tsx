"use client";

import { useActionState } from "react";
import { Field, FormMessage, inputClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";

export function AddOptionForm({
  action,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <FormMessage ok={state.ok} message={state.message} />

      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <Field
          label="Option"
          htmlFor="optionName"
          error={state.errors?.name}
        >
          <input
            id="optionName"
            name="optionName"
            required
            maxLength={50}
            placeholder="Size"
            className={inputClass}
          />
        </Field>

        <Field
          label="Values"
          htmlFor="optionValues"
          error={state.errors?.values}
          hint="Comma separated, e.g. S, M, L, XL"
        >
          <input
            id="optionValues"
            name="optionValues"
            required
            placeholder="S, M, L, XL"
            className={inputClass}
          />
        </Field>
      </div>

      <div>
        <SubmitButton variant="secondary" pendingLabel="Adding...">
          Add option
        </SubmitButton>
      </div>
    </form>
  );
}
