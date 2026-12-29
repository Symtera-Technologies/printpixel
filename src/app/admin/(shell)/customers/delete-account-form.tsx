"use client";

import { useActionState } from "react";
import { FormMessage, dangerButtonClass } from "@/components/ui/form";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";

/**
 * Deletes an account that never ordered, which also frees its email address.
 *
 * Only offered for an account with no orders, and the server refuses one with
 * orders regardless of what this screen rendered -- a Server Action is
 * reachable by direct POST, so the check that matters is the one in
 * lib/customers-admin.ts.
 *
 * The confirm() is honest about the one thing that is not obvious: a closed
 * account keeps its address reserved, so until the row is gone the person
 * cannot sign up again with it. That is why "close" and "delete" are two
 * different buttons rather than one.
 */
export function DeleteAccountForm({
  action,
  name,
  email,
}: {
  // Takes neither the previous state nor the form body: there is nothing to
  // read off this form but the intent, and the id is bound by the server
  // component. A narrower function is assignable where useActionState wants a
  // wider one.
  action: () => Promise<ActionState>;
  name: string;
  email: string;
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
          disabled={pending}
          className={dangerButtonClass}
          onClick={(event) => {
            if (
              !window.confirm(
                `Delete ${name}'s account for good? This cannot be undone from the admin. ${email} becomes available to sign up again. They have no orders, so nothing the shop sold is affected.`,
              )
            ) {
              event.preventDefault();
            }
          }}
        >
          {pending ? "Deleting..." : "Delete this account"}
        </button>
      </div>
    </form>
  );
}
