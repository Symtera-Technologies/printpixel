"use client";

import { useActionState } from "react";
import { lookupOrderAction } from "@/app/(store)/order/lookup/actions";
import { EMPTY_ACTION_STATE } from "@/lib/action-state";
import { Field, Notice, Submit } from "./member-forms";

/**
 * "Find my order."
 *
 * Two fields, and both are required: the order number, and the email or phone
 * number on the order. The number alone is not proof -- it travels in emails,
 * screenshots and chat threads -- and the page it unlocks holds an address.
 *
 * The failure message never says which half was wrong. Saying "that order
 * exists, but the email is wrong" would turn the form into an oracle for
 * which order numbers are real.
 */
export function OrderLookupForm({
  defaultNumber = "",
}: {
  defaultNumber?: string;
}) {
  const [state, formAction, pending] = useActionState(
    lookupOrderAction,
    EMPTY_ACTION_STATE,
  );
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="space-y-5">
      {/* Success is a redirect, so the only message this ever shows is a refusal. */}
      <Notice ok={false} message={state.ok ? undefined : state.message} />
      <Field
        name="number"
        label="Order number"
        defaultValue={defaultNumber}
        placeholder="ORD-260428-ABC234"
        hint="It is on your receipt."
        autoComplete="off"
        code
        errors={errors}
      />
      <Field
        name="contact"
        label="Email or phone on the order"
        autoComplete="email"
        errors={errors}
      />
      <Submit pending={pending} busy="Looking...">
        Find my order
      </Submit>
    </form>
  );
}
