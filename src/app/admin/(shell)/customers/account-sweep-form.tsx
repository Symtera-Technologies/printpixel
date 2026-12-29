"use client";

import { useActionState } from "react";
import {
  FormMessage,
  inputClass,
  secondaryButtonClass,
} from "@/components/ui/form";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";

/**
 * Clears sign-ups that never became customers.
 *
 * The counterpart to the dashboard's cart sweep, and the same shape: the
 * threshold is a field because what counts as abandoned is the shop's
 * judgement, and the count above this form says what the sweep would remove
 * before it runs.
 *
 * There is no "also delete accounts with orders" option, deliberately. That is
 * not a checkbox this screen should own -- the query excludes them and the
 * library refuses them.
 */
export function AccountSweepForm({
  action,
  defaultDays,
  stale,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  defaultDays: number;
  stale: number;
}) {
  const [state, formAction, pending] = useActionState(
    action,
    EMPTY_ACTION_STATE,
  );

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <FormMessage ok={state.ok} message={state.message} />

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label
            htmlFor="days"
            className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400"
          >
            Signed up more than (days) ago
          </label>
          <input
            id="days"
            name="days"
            type="number"
            min={7}
            max={3650}
            defaultValue={defaultDays}
            required
            className={`${inputClass} w-28`}
          />
        </div>

        <button
          type="submit"
          disabled={pending || stale === 0}
          className={secondaryButtonClass}
          onClick={(event) => {
            if (
              !window.confirm(
                `Delete ${stale} account${stale === 1 ? "" : "s"} with no orders? This cannot be undone, and each address becomes available to sign up again. Accounts that have ordered are never touched.`,
              )
            ) {
              event.preventDefault();
            }
          }}
        >
          {pending ? "Clearing..." : "Clear unused accounts"}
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
