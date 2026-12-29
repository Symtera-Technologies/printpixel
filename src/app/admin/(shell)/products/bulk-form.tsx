"use client";

import type { ReactNode } from "react";
import { useActionState } from "react";
import {
  FormMessage,
  buttonClass,
  secondaryButtonClass,
} from "@/components/ui/form";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";

/**
 * The product list's bulk bar, and the form that carries the ticked rows.
 *
 * The same shape as the order queue's: the form wraps the server-rendered
 * table because the checkboxes are table cells, and each button names its own
 * operation in `value`, which is how one form with no JavaScript offers five
 * moves.
 *
 * Every move offered is reversible from this same bar, which is why there is
 * no delete here -- see lib/products-admin.ts.
 */

type Action = (
  previous: ActionState,
  formData: FormData,
) => Promise<ActionState>;

const MOVES = [
  { value: "PUBLISHED", label: "Publish", primary: true },
  { value: "DRAFT", label: "Move to draft" },
  { value: "ARCHIVED", label: "Archive" },
  { value: "feature", label: "Feature" },
  { value: "unfeature", label: "Unfeature" },
];

export function BulkProductForm({
  action,
  children,
}: {
  action: Action;
  children: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(
    action,
    EMPTY_ACTION_STATE,
  );

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
        <FormMessage ok={state.ok} message={state.message} />
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-xs font-medium text-zinc-600 dark:text-zinc-400">
            With the ticked products:
          </span>
          {MOVES.map((move) => (
            <button
              key={move.value}
              type="submit"
              name="op"
              value={move.value}
              disabled={pending}
              className={move.primary ? buttonClass : secondaryButtonClass}
            >
              {move.label}
            </button>
          ))}
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            Deleting stays one product at a time.
          </span>
        </div>
      </div>

      {children}
    </form>
  );
}
