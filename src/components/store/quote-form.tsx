"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  type FormEvent,
  type ReactNode,
} from "react";
import { requestQuoteAction } from "@/app/(store)/p/[slug]/actions";
import { labelClass } from "@/components/ui/form";
import { EMPTY_ACTION_STATE } from "@/lib/action-state";
import { ARTWORK_ACCEPT, ARTWORK_MAX_BYTES } from "@/lib/artwork-rules";
import { Field, fieldClass, Notice, Submit } from "./member-forms";

/**
 * "Ask for a quote", under the text of /p/custom-quote.
 *
 * For the job the catalogue cannot price, so the job is described in words
 * rather than picked from options. Only what a price needs is required: what,
 * how many, where to, and a phone number to answer on.
 *
 * Works with scripting off, like every form here: the POST response is the
 * page again, carrying the same errors or the same thank-you.
 */

const ARTWORK_MB = ARTWORK_MAX_BYTES / (1024 * 1024);

/** A label, its control, and the error or hint under it. */
function Row({
  name,
  label,
  error,
  hint,
  children,
}: {
  name: string;
  label: string;
  error?: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={name} className={labelClass}>
        {label}
      </label>
      {children}
      {error ? (
        <p
          id={`${name}-note`}
          className="border-l-[3px] border-magenta pl-2 text-sm text-ink"
        >
          {error}
        </p>
      ) : (
        <p id={`${name}-note`} className="text-sm text-ink-soft">
          {hint}
        </p>
      )}
    </div>
  );
}

export function QuoteForm() {
  const [state, formAction, pending] = useActionState(
    requestQuoteAction,
    EMPTY_ACTION_STATE,
  );
  const errors = state.errors ?? {};
  const form = useRef<HTMLFormElement>(null);
  const sent = useRef<HTMLDivElement>(null);

  // The answer arrives a screen away from the button that asked for it, so
  // focus goes to it: the thank-you, or the first box that needs correcting.
  useEffect(() => {
    if (state.ok) sent.current?.focus();
    else form.current?.querySelector<HTMLElement>("[aria-invalid]")?.focus();
  }, [state]);

  // Dispatched by hand, as the checkout does: React empties a form after its
  // action, and a refused request must not cost somebody what they typed.
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  }

  if (state.ok) {
    return (
      <div
        ref={sent}
        tabIndex={-1}
        className="ui-msg ui-msg--ok space-y-1 px-5 py-4 outline-none"
      >
        <h2 className="font-display text-2xl">Request sent</h2>
        <p>{state.message}</p>
      </div>
    );
  }

  return (
    <form
      ref={form}
      action={formAction}
      onSubmit={onSubmit}
      aria-label="Quote request"
      className="space-y-8"
    >
      <fieldset className="space-y-5 border-t border-border-subtle pt-6">
        <legend className="font-display float-left w-full text-2xl">
          The job
        </legend>
        <div className="clear-both">
          <Field
            name="product"
            label="What do you need printed?"
            hint="With its size and material if you know them. For example: A5 flyers, 130 gsm, printed both sides."
            autoComplete="off"
            errors={errors}
          />
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            name="quantity"
            label="Quantity"
            type="number"
            autoComplete="off"
            errors={errors}
          />
          <Field
            name="city"
            label="Deliver to (city)"
            autoComplete="address-level2"
            errors={errors}
          />
        </div>
        {/* As wide as the box above it, not the whole row: it holds a date. */}
        <div className="sm:w-[calc(50%-0.625rem)]">
          <Field
            name="neededBy"
            label="Needed by (optional)"
            type="date"
            required={false}
            autoComplete="off"
            errors={errors}
          />
        </div>
        <Row
          name="details"
          label="Anything else (optional)"
          error={errors.details}
          hint="Colours, finish, several designs, or that you need design help."
        >
          <textarea
            id="details"
            name="details"
            rows={4}
            maxLength={2000}
            aria-invalid={errors.details ? true : undefined}
            aria-describedby="details-note"
            className={fieldClass}
          />
        </Row>
        <Row
          name="artwork"
          label="Artwork (optional)"
          error={errors.artwork}
          hint={`One PNG, JPEG or WebP image, up to ${ARTWORK_MB} MB. No artwork yet? Leave this empty.`}
        >
          <input
            id="artwork"
            name="artwork"
            type="file"
            accept={ARTWORK_ACCEPT}
            aria-invalid={errors.artwork ? true : undefined}
            aria-describedby="artwork-note"
            // Refused here so the browser says why: a file past the server's
            // body limit dies in transport, with no message of ours at all.
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.setCustomValidity(
                file && file.size > ARTWORK_MAX_BYTES
                  ? `Artwork files can be up to ${ARTWORK_MB} MB.`
                  : "",
              );
            }}
            className={`${fieldClass} file:mr-3 file:border-0 file:bg-ink file:px-3 file:py-1 file:text-sm file:font-semibold file:text-black`}
          />
        </Row>
      </fieldset>

      <fieldset className="space-y-5 border-t border-border-subtle pt-6">
        <legend className="font-display float-left w-full text-2xl">
          How to reach you
        </legend>
        <div className="clear-both grid gap-5 sm:grid-cols-2">
          <Field name="name" label="Your name" autoComplete="name" errors={errors} />
          <Field
            name="phone"
            label="Phone or WhatsApp"
            type="tel"
            autoComplete="tel"
            errors={errors}
          />
        </div>
        <Field
          name="email"
          label="Email (optional)"
          type="email"
          autoComplete="email"
          required={false}
          errors={errors}
        />
      </fieldset>

      {/* Not for people: see requestQuoteAction. */}
      <div aria-hidden="true" className="hidden">
        <label>
          Leave this empty
          <input name="subject" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      <div className="space-y-4">
        <Notice ok={false} message={state.message} />
        <Submit pending={pending} busy="Sending...">
          Send request
        </Submit>
      </div>
    </form>
  );
}
