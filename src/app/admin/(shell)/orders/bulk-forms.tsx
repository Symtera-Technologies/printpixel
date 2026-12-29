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
 * The queue's bulk bar, and the form that carries the ticked orders.
 *
 * The form wraps the table -- the checkboxes are table cells -- so this
 * component takes the server-rendered table as children. Each button names the
 * operation in its own `value`, which is how one form with no JavaScript
 * offers "print their slips" and four status moves at once.
 *
 * The moves offered are fixed rather than worked out from the selection: which
 * ones are legal differs per order, and the server checks each one anyway. It
 * reports exactly which orders it could not move and why, which is more useful
 * than a bar that greys itself out.
 */

type Action = (
  previous: ActionState,
  formData: FormData,
) => Promise<ActionState>;

const MOVES = [
  { value: "CONFIRMED", label: "Confirm" },
  { value: "PACKED", label: "Mark packed" },
  { value: "SHIPPED", label: "Mark shipped" },
  { value: "DELIVERED", label: "Mark delivered" },
];

export function BulkForm({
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
            With the ticked orders:
          </span>
          <button
            type="submit"
            name="op"
            value="slips"
            disabled={pending}
            className={buttonClass}
          >
            Packing slips
          </button>
          {MOVES.map((move) => (
            <button
              key={move.value}
              type="submit"
              name="op"
              value={move.value}
              disabled={pending}
              className={secondaryButtonClass}
            >
              {move.label}
            </button>
          ))}
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            Cancelling stays one order at a time.
          </span>
        </div>
      </div>

      {children}
    </form>
  );
}
