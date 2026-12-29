"use client";

import { useActionState } from "react";
import { Field, FormMessage, inputClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE } from "@/lib/action-state";
import { saveMappingAction } from "../actions";

export type MappingField = {
  key: string;
  label: string;
  required: boolean;
  chosen: string;
};

/**
 * Our fields on the left, their columns on the right.
 *
 * The prefill is an exact alias match and nothing cleverer: a fuzzy guess that
 * put "Order Total" on our subtotal would have to be noticed to be corrected,
 * and the money would be wrong in silence if it were not.
 */
export function MappingForm({
  batchId,
  fields,
  headers,
}: {
  batchId: string;
  fields: MappingField[];
  headers: string[];
}) {
  const [state, action] = useActionState(saveMappingAction, EMPTY_ACTION_STATE);

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="batchId" value={batchId} />

      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map((field) => (
          <Field
            key={field.key}
            label={field.required ? `${field.label} *` : field.label}
            htmlFor={`map_${field.key}`}
          >
            <select
              id={`map_${field.key}`}
              name={`map_${field.key}`}
              defaultValue={field.chosen}
              className={inputClass}
            >
              <option value="">&mdash; not in this file &mdash;</option>
              {headers.map((header) => (
                <option key={header} value={header}>
                  {header}
                </option>
              ))}
            </select>
          </Field>
        ))}
      </div>

      <FormMessage ok={state.ok} message={state.message} />

      <div>
        <SubmitButton pendingLabel="Saving...">Save mapping</SubmitButton>
      </div>
    </form>
  );
}
