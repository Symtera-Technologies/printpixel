"use client";

import { useActionState } from "react";
import type { ReactNode } from "react";
import { clsx } from "clsx";
import {
  changeMemberPasswordAction,
  claimOrderAction,
  registerMemberAction,
  saveMemberProfileAction,
  signInMemberAction,
} from "@/app/(store)/account/actions";
import { inputClass, labelClass } from "@/components/ui/form";
import { EMPTY_ACTION_STATE } from "@/lib/action-state";

/**
 * Every form in the member portal.
 *
 * They live together because they are the same form five times over -- a
 * handful of fields, `useActionState`, errors rendered beside the field they
 * belong to -- and because they all have to work with scripting off, where
 * the POST response is the re-rendered page carrying the same errors.
 *
 * The inputs and labels are the shared primitives from components/ui, which
 * app/brand.css dresses for the storefront; what is added here is the wiring
 * those do not carry -- an error tied to its field by id, and a field that
 * shows it is the one at fault.
 */

// The shared input switches its outline off, so the focus ring is put back
// here in full. `!` on the error border because the brand sheet's own border
// colour is unlayered and would otherwise outrank any utility.
export const fieldClass = `${inputClass} focus-visible:outline-solid focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-yellow aria-invalid:border-magenta!`;

/**
 * The form-level answer: a magenta bar for a refusal and a cyan one for a
 * success, beside paper-coloured words. The sentence is the part that has to
 * be read, so the ink is never the type.
 */
export function Notice({ ok, message }: { ok?: boolean; message?: string }) {
  if (!message) return null;
  return (
    <p
      role={ok ? "status" : "alert"}
      className={clsx("ui-msg px-4 py-3 text-sm", ok && "ui-msg--ok")}
    >
      {message}
    </p>
  );
}

/** One text input with its label, hint and error, wired to the field name. */
export function Field({
  name,
  label,
  errors,
  type = "text",
  autoComplete,
  required = true,
  defaultValue,
  placeholder,
  hint,
  code = false,
}: {
  name: string;
  label: string;
  errors: Record<string, string>;
  type?: string;
  autoComplete?: string;
  required?: boolean;
  defaultValue?: string;
  placeholder?: string;
  hint?: string;
  /** An order number: shown in capitals, never spell-checked. */
  code?: boolean;
}) {
  const error = errors[name];
  const note = error ? `${name}-error` : hint ? `${name}-hint` : undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={name} className={labelClass}>
        {label}
      </label>
      <input
        id={name}
        name={name}
        type={type}
        autoComplete={autoComplete}
        required={required}
        defaultValue={defaultValue}
        placeholder={placeholder}
        spellCheck={code ? false : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={note}
        className={code ? `${fieldClass} uppercase` : fieldClass}
      />
      {error ? (
        <p
          id={`${name}-error`}
          className="border-l-[3px] border-magenta pl-2 text-sm text-ink"
        >
          {error}
        </p>
      ) : hint ? (
        <p id={`${name}-hint`} className="text-sm text-ink-soft">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function Submit({
  pending,
  busy,
  children,
}: {
  pending: boolean;
  busy: string;
  children: ReactNode;
}) {
  return (
    // The wrapper keeps the button's stacked plates inside the form's own box.
    <div className="pb-2.5 pt-1">
      <button type="submit" disabled={pending} className="btn">
        {pending ? busy : children}
      </button>
    </div>
  );
}

// ------------------------------------------------------------- getting in

/**
 * Where to go afterwards, when it is not the portal.
 *
 * Carried as a hidden field rather than read from the URL by the action,
 * because a Server Action does not get the page's query string. "checkout" is
 * the only value either action honours, so a POST that invents its own gets
 * the portal like everybody else.
 */
type Next = "checkout";

function NextField({ next }: { next?: Next }) {
  return next ? <input type="hidden" name="next" value={next} /> : null;
}

export function SignInForm({ next }: { next?: Next }) {
  const [state, formAction, pending] = useActionState(
    signInMemberAction,
    EMPTY_ACTION_STATE,
  );
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="space-y-5">
      <NextField next={next} />
      <Notice ok={state.ok} message={state.message} />
      <Field
        name="email"
        label="Email"
        type="email"
        autoComplete="email"
        errors={errors}
      />
      <Field
        name="password"
        label="Password"
        type="password"
        autoComplete="current-password"
        errors={errors}
      />
      <Submit pending={pending} busy="Signing in...">
        Sign in
      </Submit>
    </form>
  );
}

export function RegisterForm({ next }: { next?: Next }) {
  const [state, formAction, pending] = useActionState(
    registerMemberAction,
    EMPTY_ACTION_STATE,
  );
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="space-y-5">
      <NextField next={next} />
      <Notice ok={state.ok} message={state.message} />
      <Field name="name" label="Your name" autoComplete="name" errors={errors} />
      <Field
        name="email"
        label="Email"
        type="email"
        autoComplete="email"
        errors={errors}
      />
      <Field
        name="password"
        label="Password"
        type="password"
        autoComplete="new-password"
        hint="At least 8 characters."
        errors={errors}
      />
      <Submit pending={pending} busy="Creating account...">
        Create account
      </Submit>
    </form>
  );
}

// ---------------------------------------------------------------- the self

export type ProfileValues = {
  name: string;
  phone: string;
  address1: string;
  address2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
};

export function ProfileForm({ initial }: { initial: ProfileValues }) {
  const [state, formAction, pending] = useActionState(
    saveMemberProfileAction,
    EMPTY_ACTION_STATE,
  );
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="space-y-6">
      <Notice ok={state.ok} message={state.message} />

      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          name="name"
          label="Your name"
          autoComplete="name"
          defaultValue={initial.name}
          errors={errors}
        />
        <Field
          name="phone"
          label="Phone"
          type="tel"
          autoComplete="tel"
          required={false}
          defaultValue={initial.phone}
          errors={errors}
        />
      </div>

      <fieldset className="space-y-5 border-t border-border-subtle pt-6">
        <legend className="font-display float-left w-full text-2xl">
          Delivery address
        </legend>
        <p className="clear-both text-sm text-ink-soft">
          Filled in for you at checkout. Orders already placed keep the address
          they were placed with.
        </p>
        <Field
          name="address1"
          label="Address"
          autoComplete="address-line1"
          required={false}
          defaultValue={initial.address1}
          errors={errors}
        />
        <Field
          name="address2"
          label="Apartment, suite (optional)"
          autoComplete="address-line2"
          required={false}
          defaultValue={initial.address2}
          errors={errors}
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            name="city"
            label="City"
            autoComplete="address-level2"
            required={false}
            defaultValue={initial.city}
            errors={errors}
          />
          <Field
            name="state"
            label="State or region"
            autoComplete="address-level1"
            required={false}
            defaultValue={initial.state}
            errors={errors}
          />
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            name="postalCode"
            label="Postal code"
            autoComplete="postal-code"
            required={false}
            defaultValue={initial.postalCode}
            errors={errors}
          />
          <Field
            name="country"
            label="Country"
            autoComplete="country-name"
            required={false}
            defaultValue={initial.country}
            errors={errors}
          />
        </div>
      </fieldset>

      <Submit pending={pending} busy="Saving...">
        Save details
      </Submit>
    </form>
  );
}

export function PasswordForm() {
  const [state, formAction, pending] = useActionState(
    changeMemberPasswordAction,
    EMPTY_ACTION_STATE,
  );
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="space-y-5">
      <Notice ok={state.ok} message={state.message} />
      <Field
        name="current"
        label="Current password"
        type="password"
        autoComplete="current-password"
        errors={errors}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          name="password"
          label="New password"
          type="password"
          autoComplete="new-password"
          hint="At least 8 characters."
          errors={errors}
        />
        <Field
          name="confirm"
          label="New password again"
          type="password"
          autoComplete="new-password"
          errors={errors}
        />
      </div>
      <Submit pending={pending} busy="Changing...">
        Change password
      </Submit>
    </form>
  );
}

// ------------------------------------------------------- an older order

/**
 * Attaching a guest order to the account.
 *
 * The same two fields /order/lookup asks for, and the same refusal when they
 * do not match -- which is deliberate: passing this check is already enough
 * to read the whole receipt, so attaching the order grants nothing more. See
 * claimOrderForMember() in lib/members.ts.
 */
export function ClaimOrderForm() {
  const [state, formAction, pending] = useActionState(
    claimOrderAction,
    EMPTY_ACTION_STATE,
  );
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="space-y-5">
      <Notice ok={state.ok} message={state.message} />
      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          name="number"
          label="Order number"
          placeholder="ORD-260428-ABC234"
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
      </div>
      <Submit pending={pending} busy="Checking...">
        Add this order
      </Submit>
    </form>
  );
}
