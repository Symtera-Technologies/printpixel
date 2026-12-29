"use client";

import { useActionState } from "react";
import { Field, FormMessage, inputClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";

export type MailFormValues = {
  mode: "off" | "log" | "smtp";
  host: string;
  port: number;
  secure: boolean;
  user: string;
  fromName: string;
  fromAddress: string;
  notifyAddress: string;
  /** Whether a password is stored. Never the password. */
  hasPassword: boolean;
  /** A stored password that will not decrypt -- see lib/secrets.ts. */
  passwordUnreadable: boolean;
};

/**
 * Third-party SMTP, typed in rather than deployed.
 *
 * The password field is write-only: it starts empty every time, and leaving it
 * empty keeps whatever is stored. That is the only honest way to render a
 * secret the server cannot read back to you, and it means editing the from
 * address does not cost you a working mail account.
 */
export function MailSettingsForm({
  action,
  initial,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  initial: MailFormValues;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormMessage ok={state.ok} message={state.message} />

      <Field
        label="Sending"
        htmlFor="mode"
        error={state.errors?.mode}
        hint="Off sends nothing. Log writes each message to the server log, which is the safe way to try the wording out. SMTP really sends."
      >
        <select
          id="mode"
          name="mode"
          defaultValue={initial.mode}
          className={inputClass}
        >
          <option value="off">Off -- no email is sent</option>
          <option value="log">Log only -- write to the server log</option>
          <option value="smtp">SMTP -- send through the server below</option>
        </select>
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="From name"
          htmlFor="fromName"
          error={state.errors?.fromName}
          hint="Shown as the sender. Usually the shop's name."
        >
          <input
            id="fromName"
            name="fromName"
            maxLength={120}
            defaultValue={initial.fromName}
            className={inputClass}
          />
        </Field>

        <Field
          label="From address"
          htmlFor="fromAddress"
          error={state.errors?.fromAddress}
          hint="Most providers insist this is a mailbox you own."
        >
          <input
            id="fromAddress"
            name="fromAddress"
            type="email"
            maxLength={200}
            defaultValue={initial.fromAddress}
            className={inputClass}
          />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="SMTP host"
          htmlFor="host"
          error={state.errors?.host}
          hint="e.g. smtp.gmail.com."
        >
          <input
            id="host"
            name="host"
            maxLength={200}
            autoComplete="off"
            defaultValue={initial.host}
            className={inputClass}
          />
        </Field>

        <Field
          label="Port"
          htmlFor="port"
          error={state.errors?.port}
          hint="587, or 465 with TLS."
        >
          <input
            id="port"
            name="port"
            type="number"
            min={1}
            max={65535}
            required
            defaultValue={initial.port}
            className={inputClass}
          />
        </Field>

        <Field
          label="Username"
          htmlFor="user"
          error={state.errors?.user}
          hint="Blank for a server that needs no login."
        >
          <input
            id="user"
            name="user"
            maxLength={200}
            autoComplete="off"
            defaultValue={initial.user}
            className={inputClass}
          />
        </Field>
      </div>

      <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
        <input
          type="checkbox"
          name="secure"
          defaultChecked={initial.secure}
          className="size-4"
        />
        Connect with TLS from the start (port 465). Leave this off for 587,
        which upgrades the connection itself.
      </label>

      <Field
        label="Password"
        htmlFor="password"
        error={state.errors?.password}
        hint={
          initial.passwordUnreadable
            ? "The stored password cannot be read -- type it again to replace it."
            : initial.hasPassword
              ? "A password is stored. Leave this blank to keep it."
              : "Stored encrypted. Many providers want an app password here rather than your own."
        }
      >
        <input
          id="password"
          name="password"
          type="password"
          maxLength={500}
          autoComplete="new-password"
          placeholder={initial.hasPassword ? "Unchanged" : ""}
          className={inputClass}
        />
      </Field>

      <Field
        label="Send the shop a copy of new orders"
        htmlFor="notifyAddress"
        error={state.errors?.notifyAddress}
        hint="Optional. One copy per new order, not per status change."
      >
        <input
          id="notifyAddress"
          name="notifyAddress"
          type="email"
          maxLength={200}
          defaultValue={initial.notifyAddress}
          className={inputClass}
        />
      </Field>

      <div className="flex gap-2">
        <SubmitButton pendingLabel="Saving...">Save email settings</SubmitButton>
      </div>
    </form>
  );
}

/** The test send, as its own form so a failure does not look like a save. */
export function TestEmailForm({
  action,
  to,
}: {
  action: (previous: ActionState) => Promise<ActionState>;
  to: string;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="space-y-2">
      <FormMessage ok={state.ok} message={state.message} />
      <SubmitButton variant="secondary" pendingLabel="Sending...">
        Send a test email
      </SubmitButton>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        Goes to {to}, the address you signed in with.
      </p>
    </form>
  );
}
