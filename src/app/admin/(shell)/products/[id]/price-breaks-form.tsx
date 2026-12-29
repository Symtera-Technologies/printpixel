"use client";

import { useActionState, useState } from "react";
import { FormMessage, inputClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";
import { PRICE_BREAK_LIMIT } from "@/lib/validation";

/**
 * The Bulk pricing card: up to five "this many or more, this much off" rows.
 *
 * Always the same five rows. One left empty is simply not a break, so there
 * is nothing to add, remove or reorder, and the card works with scripting off.
 * The rows are held in state because React empties a form after its action,
 * and a refused save must not cost the admin what they typed.
 */
export function PriceBreaksForm({
  action,
  breaks,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  breaks: { minQty: number; percentOff: number }[];
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);
  const errors = state.errors ?? {};
  const [rows, setRows] = useState(() =>
    Array.from({ length: PRICE_BREAK_LIMIT }, (_, at) => ({
      minQty: String(breaks[at]?.minQty ?? ""),
      percentOff: String(breaks[at]?.percentOff ?? ""),
    })),
  );
  const edit = (at: number, field: "minQty" | "percentOff", value: string) =>
    setRows(rows.map((row, i) => (i === at ? { ...row, [field]: value } : row)));

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormMessage ok={state.ok} message={state.message} />

      <ol className="flex flex-col gap-3">
        {rows.map((row, at) => {
          const error = errors[`${at}.minQty`] ?? errors[`${at}.percentOff`];
          return (
            <li key={at} className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
                <input
                  name="minQty"
                  type="number"
                  min={2}
                  inputMode="numeric"
                  value={row.minQty}
                  onChange={(event) => edit(at, "minQty", event.target.value)}
                  aria-label={`Break ${at + 1}: quantity`}
                  aria-invalid={errors[`${at}.minQty`] ? true : undefined}
                  aria-describedby={error ? `break-${at}-error` : undefined}
                  className={`${inputClass} w-28!`}
                />
                <span>or more:</span>
                <input
                  name="percentOff"
                  type="number"
                  min={1}
                  max={90}
                  inputMode="numeric"
                  value={row.percentOff}
                  onChange={(event) => edit(at, "percentOff", event.target.value)}
                  aria-label={`Break ${at + 1}: percent off`}
                  aria-invalid={errors[`${at}.percentOff`] ? true : undefined}
                  aria-describedby={error ? `break-${at}-error` : undefined}
                  className={`${inputClass} w-20!`}
                />
                <span>% off</span>
              </div>
              {error ? (
                <p
                  id={`break-${at}-error`}
                  className="ui-error text-xs text-red-600 dark:text-red-400"
                >
                  {error}
                </p>
              ) : null}
            </li>
          );
        })}
      </ol>

      <div>
        <SubmitButton pendingLabel="Saving...">Save bulk pricing</SubmitButton>
      </div>
    </form>
  );
}
