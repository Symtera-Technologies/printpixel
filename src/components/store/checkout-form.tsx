"use client";

import { startTransition, useActionState, type FormEvent } from "react";
import { placeOrderAction } from "@/app/(store)/checkout/actions";
import { EMPTY_ACTION_STATE } from "@/lib/action-state";

/**
 * The delivery form.
 *
 * One client component around `useActionState` so field errors come back next
 * to the fields they belong to, with or without JavaScript: with scripting off
 * the POST response is the re-rendered page carrying the same errors.
 *
 * Validation is deliberately thin -- postal codes and phone numbers are
 * written a dozen ways and a courier reads them, not a parser. The server
 * schema is the authority; `required` here only saves a round trip.
 *
 * The form also carries the quote it was rendered with, in hidden fields: the
 * line prices, the shipping and the total the shopper can see next to the
 * button. placeOrder() compares them with the live cart and refuses the order
 * if anything moved, so the price on screen is the only price that can be
 * charged. Nothing is read FROM these fields -- the order's own figures come
 * from the database either way.
 */

/** The numbers this form was rendered with. Shaped, not imported, so the
 *  client bundle stays clear of the server-only orders module. */
type Quote = {
  subtotalMinor: number;
  shippingMinor: number;
  totalMinor: number;
  /** lineId:variantId:qty:unitPriceMinor per line, joined with "|". */
  lines: string;
};

// 16px text, or iOS zooms the page when a field takes focus.
const inputClass =
  "min-h-11 w-full border border-border-subtle bg-surface px-3.5 py-2 text-base text-ink outline-none transition-colors placeholder:text-ink-soft hover:border-ink focus:border-ink aria-invalid:border-magenta";

function Row({
  name,
  label,
  error,
  children,
}: {
  name: string;
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={name} className="text-sm font-semibold text-ink">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${name}-error`} className="text-sm font-medium text-magenta">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * What a signed-in member's saved details fill in. Every field optional: an
 * account may have nothing but a name, and the form is the same form either
 * way -- nothing is locked, because the delivery address of one order is not
 * a fact about the account.
 */
export type CheckoutDefaults = Partial<{
  customerName: string;
  email: string;
  phone: string;
  address1: string;
  address2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}>;

export function CheckoutForm({
  defaultCountry,
  quote,
  totalLabel,
  defaults = {},
}: {
  defaultCountry: string;
  quote: Quote;
  /** The total, already formatted in the store's currency. */
  totalLabel: string;
  defaults?: CheckoutDefaults;
}) {
  const [state, formAction, pending] = useActionState(
    placeOrderAction,
    EMPTY_ACTION_STATE,
  );
  const errors = state.errors ?? {};

  // Dispatched by hand rather than left to <form action>: React resets a form
  // after its action, and a refused order must not cost the shopper the nine
  // fields they just typed. Without scripting the form still posts natively.
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  }

  const text = (
    name: string,
    label: string,
    options: {
      autoComplete?: string;
      type?: string;
      required?: boolean;
      defaultValue?: string;
      placeholder?: string;
    } = {},
  ) => (
    <Row name={name} label={label} error={errors[name]}>
      <input
        id={name}
        name={name}
        type={options.type ?? "text"}
        autoComplete={options.autoComplete}
        required={options.required ?? true}
        // The caller's own default wins where it has one -- the country field
        // falls back to the shop's country for a guest -- and the saved
        // details fill in the rest.
        defaultValue={
          options.defaultValue ??
          defaults[name as keyof CheckoutDefaults] ??
          undefined
        }
        placeholder={options.placeholder}
        aria-invalid={errors[name] ? true : undefined}
        aria-describedby={errors[name] ? `${name}-error` : undefined}
        className={inputClass}
      />
    </Row>
  );

  return (
    <form action={formAction} onSubmit={onSubmit} className="space-y-8">
      {/* The quote under confirmation. Changing these cannot change what is
          charged; it can only make the order fail to match and be refused. */}
      <input
        type="hidden"
        name="quotedSubtotalMinor"
        value={quote.subtotalMinor}
      />
      <input
        type="hidden"
        name="quotedShippingMinor"
        value={quote.shippingMinor}
      />
      <input type="hidden" name="quotedTotalMinor" value={quote.totalMinor} />
      <input type="hidden" name="quotedLines" value={quote.lines} />

      {state.message && !state.ok ? (
        <p
          role="alert"
          className="border-l-4 border-magenta bg-surface px-4 py-3 text-ink"
        >
          {state.message}
        </p>
      ) : null}

      {/* min-w-0: a fieldset is as wide as its widest content by default,
          which on a phone pushes the fields off the side of the page. */}
      <fieldset className="min-w-0 space-y-5">
        <legend className="font-display mb-5 text-3xl text-ink sm:text-4xl">
          Where is it going?
        </legend>
        {text("customerName", "Full name", { autoComplete: "name" })}
        <div className="grid gap-5 sm:grid-cols-2">
          {text("email", "Email", { type: "email", autoComplete: "email" })}
          {text("phone", "Phone", { type: "tel", autoComplete: "tel" })}
        </div>
        {text("address1", "Address", { autoComplete: "address-line1" })}
        {text("address2", "Apartment, suite (optional)", {
          autoComplete: "address-line2",
          required: false,
        })}
        <div className="grid gap-5 sm:grid-cols-2">
          {text("city", "City", { autoComplete: "address-level2" })}
          {text("state", "State or region", {
            autoComplete: "address-level1",
          })}
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          {text("postalCode", "Postal code", { autoComplete: "postal-code" })}
          {text("country", "Country", {
            autoComplete: "country-name",
            // A saved country beats the shop's own: somebody who has told us
            // where they live has told us something more specific than "most
            // of our customers are here".
            defaultValue: defaults.country || defaultCountry,
          })}
        </div>
      </fieldset>

      <Row name="notes" label="Delivery notes (optional)" error={errors.notes}>
        <textarea
          id="notes"
          name="notes"
          rows={3}
          placeholder="Gate code, landmark, best time to call"
          className={inputClass}
        />
      </Row>

      <div className="space-y-5 border-t border-border-subtle pt-6">
        <p className="flex items-baseline justify-between gap-4">
          <span className="text-ink-soft">Due on delivery</span>
          <span className="font-display text-3xl text-ink">{totalLabel}</span>
        </p>

        {/* Said again beside the button: the alert above is at the top of a
            long form, off screen for whoever has just pressed "Place order".
            No role here, so a screen reader hears it once. */}
        {state.message && !state.ok ? (
          <p className="border-l-4 border-magenta pl-3 text-ink">
            {state.message}
          </p>
        ) : null}

        {/* mb-2 and the narrower width leave room for the button's plates,
            which are drawn below and to the right of it. */}
        <button
          type="submit"
          disabled={pending}
          className="btn mb-2 w-[calc(100%-9px)]"
        >
          {pending ? "Placing your order..." : "Place order"}
        </button>

        <p className="text-sm text-ink-soft">
          No card details are taken. You pay the courier in cash on delivery.
        </p>
      </div>
    </form>
  );
}
