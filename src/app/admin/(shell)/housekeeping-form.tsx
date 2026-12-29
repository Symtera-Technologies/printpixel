"use client";

import { useState } from "react";
import {
  FormMessage,
  inputClass,
  secondaryButtonClass,
} from "@/components/ui/form";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";
import { useActionState } from "react";

/**
 * Clears abandoned guest carts.
 *
 * The threshold is a field rather than a fixed number because what counts as
 * abandoned is the shop's judgement, not ours. The one dangerous option --
 * also clearing baskets that still have things in them -- is a checkbox that
 * starts off and asks before it runs.
 */
export function HousekeepingForm({
  action,
  defaultDays,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  defaultDays: number;
}) {
  const [state, formAction, pending] = useActionState(
    action,
    EMPTY_ACTION_STATE,
  );
  // Mirrored in state only so the confirm text can say what is about to
  // happen; the server reads the field itself.
  const [includeFilled, setIncludeFilled] = useState(false);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <FormMessage ok={state.ok} message={state.message} />

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label
            htmlFor="days"
            className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400"
          >
            Quiet for at least (days)
          </label>
          <input
            id="days"
            name="days"
            type="number"
            min={1}
            max={365}
            defaultValue={defaultDays}
            required
            className={`${inputClass} w-28`}
          />
        </div>

        <label className="flex items-center gap-2 py-2 text-sm text-zinc-700 dark:text-zinc-300">
          <input
            type="checkbox"
            name="includeFilled"
            checked={includeFilled}
            onChange={(event) => setIncludeFilled(event.currentTarget.checked)}
            className="size-4 rounded border-zinc-300 dark:border-zinc-700"
          />
          Also clear carts that still have items
        </label>

        <button
          type="submit"
          disabled={pending}
          className={secondaryButtonClass}
          onClick={(event) => {
            if (!includeFilled) return;
            const ok = window.confirm(
              "This also deletes baskets that still have items in them. A shopper who comes back will find theirs empty. Continue?",
            );
            if (!ok) event.preventDefault();
          }}
        >
          {pending ? "Clearing..." : "Clear carts"}
        </button>
      </div>

      {state.errors?.days ? (
        <p className="text-xs text-red-600 dark:text-red-400">
          {state.errors.days}
        </p>
      ) : null}
    </form>
  );
}
