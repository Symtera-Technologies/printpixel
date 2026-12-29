"use client";

import { useActionState } from "react";
import {
  FormMessage,
  dangerButtonClass,
  secondaryButtonClass,
} from "@/components/ui/form";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";

/**
 * Close or reopen an account.
 *
 * A client component so the outcome lands next to the button that caused it.
 * With scripting off it still works -- the POST response is the re-rendered
 * page carrying the same message -- and the confirm is a `confirm()` the
 * server does not depend on: closing is reversible, and the server re-reads
 * the row before changing anything either way.
 */
export function AccountStateForm({
  action,
  isActive,
  name,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  isActive: boolean;
  name: string;
}) {
  const [state, formAction, pending] = useActionState(
    action,
    EMPTY_ACTION_STATE,
  );

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <FormMessage ok={state.ok} message={state.message} />
      <div>
        <button
          type="submit"
          name="active"
          value={isActive ? "no" : "yes"}
          disabled={pending}
          className={isActive ? dangerButtonClass : secondaryButtonClass}
          onClick={(event) => {
            if (!isActive) return;
            if (
              !window.confirm(
                `Close ${name}'s account? They will be signed out everywhere and will not be able to sign in. Their orders stay exactly as they are.`,
              )
            ) {
              event.preventDefault();
            }
          }}
        >
          {pending
            ? "Saving..."
            : isActive
              ? "Close this account"
              : "Reopen this account"}
        </button>
      </div>
    </form>
  );
}
