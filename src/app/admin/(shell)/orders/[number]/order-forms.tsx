"use client";

import { useActionState } from "react";
import {
  FormMessage,
  buttonClass,
  dangerButtonClass,
  inputClass,
  secondaryButtonClass,
} from "@/components/ui/form";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";

/**
 * The three things an admin does to an order: move it along, record the money,
 * write a note.
 *
 * Client components only so that the outcome lands next to the button that
 * caused it -- "an order that is shipped cannot be marked packed" is worth
 * reading, and a plain Server Action form has nowhere to put it. With
 * scripting off the same forms still work; the POST response is the
 * re-rendered page carrying the same message.
 *
 * The target is a `value` on the submit button, so one form offers several
 * moves and the server is told which was pressed. Nothing else about the order
 * is in the form: the number is bound into the action at render time, and the
 * server re-reads the order's current state before changing anything.
 */

type Action = (
  previous: ActionState,
  formData: FormData,
) => Promise<ActionState>;

export type Choice = {
  value: string;
  label: string;
  /** Red, and asks first. For cancelling, which puts stock back. */
  danger?: boolean;
  confirm?: string;
};

function Choices({
  action,
  name,
  options,
  empty,
}: {
  action: Action;
  name: string;
  options: Choice[];
  /** What to say when there is nothing left to do. */
  empty: string;
}) {
  const [state, formAction, pending] = useActionState(
    action,
    EMPTY_ACTION_STATE,
  );

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <FormMessage ok={state.ok} message={state.message} />

      {options.length === 0 ? (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">{empty}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {options.map((option) => (
            <button
              key={option.value}
              type="submit"
              name={name}
              value={option.value}
              disabled={pending}
              className={
                option.danger
                  ? dangerButtonClass
                  : option.value === options[0]?.value
                    ? buttonClass
                    : secondaryButtonClass
              }
              onClick={
                option.confirm
                  ? (event) => {
                      if (!window.confirm(option.confirm)) {
                        event.preventDefault();
                      }
                    }
                  : undefined
              }
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
    </form>
  );
}

export function StatusActions({
  action,
  options,
}: {
  action: Action;
  options: Choice[];
}) {
  return (
    <Choices
      action={action}
      name="next"
      options={options}
      empty="This order has reached the end of its life. Nothing more to do."
    />
  );
}

export function PaymentActions({
  action,
  options,
}: {
  action: Action;
  options: Choice[];
}) {
  return (
    <Choices
      action={action}
      name="payment"
      options={options}
      empty="Nothing further to record against this order."
    />
  );
}

/**
 * The courier's details.
 *
 * Nothing is required, and an empty submission is meaningful: it clears all
 * three, which is how a number typed onto the wrong order is taken back. The
 * customer sees whatever is in here on their own order page as soon as it is
 * saved, which is what the hint says.
 */
export function TrackingForm({
  action,
  initial,
}: {
  action: Action;
  initial: { carrier: string; number: string; url: string };
}) {
  const [state, formAction, pending] = useActionState(
    action,
    EMPTY_ACTION_STATE,
  );
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <FormMessage ok={state.ok} message={state.message} />

      <label htmlFor="trackingCarrier" className="sr-only">
        Carrier
      </label>
      <input
        id="trackingCarrier"
        name="trackingCarrier"
        maxLength={80}
        defaultValue={initial.carrier}
        placeholder="Carrier, e.g. TCS"
        className={inputClass}
      />

      <label htmlFor="trackingNumber" className="sr-only">
        Tracking number
      </label>
      <input
        id="trackingNumber"
        name="trackingNumber"
        maxLength={120}
        defaultValue={initial.number}
        placeholder="Tracking number"
        className={`${inputClass} font-mono`}
      />

      <label htmlFor="trackingUrl" className="sr-only">
        Tracking link
      </label>
      <input
        id="trackingUrl"
        name="trackingUrl"
        type="url"
        inputMode="url"
        maxLength={500}
        defaultValue={initial.url}
        placeholder="https://… (optional)"
        className={inputClass}
      />
      {errors.trackingUrl ? (
        <p className="text-xs text-red-600 dark:text-red-400">
          {errors.trackingUrl}
        </p>
      ) : null}

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        Shown to the customer on their receipt and in their account. Clearing
        every field removes it.
      </p>

      <div>
        <button
          type="submit"
          disabled={pending}
          className={secondaryButtonClass}
        >
          {pending ? "Saving..." : "Save tracking"}
        </button>
      </div>
    </form>
  );
}

export function NoteForm({ action }: { action: Action }) {
  const [state, formAction, pending] = useActionState(
    action,
    EMPTY_ACTION_STATE,
  );

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <FormMessage ok={state.ok} message={state.message} />
      <label htmlFor="message" className="sr-only">
        Add a note to this order
      </label>
      <textarea
        id="message"
        name="message"
        rows={3}
        maxLength={1000}
        required
        placeholder="Called the customer, delivering Thursday."
        className={inputClass}
      />
      {state.errors?.message ? (
        <p className="text-xs text-red-600 dark:text-red-400">
          {state.errors.message}
        </p>
      ) : null}
      <div>
        <button
          type="submit"
          disabled={pending}
          className={secondaryButtonClass}
        >
          {pending ? "Adding..." : "Add note"}
        </button>
      </div>
    </form>
  );
}
