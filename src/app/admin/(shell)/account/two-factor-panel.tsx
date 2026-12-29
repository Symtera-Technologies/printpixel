"use client";

import { useActionState } from "react";
import { Field, FormMessage, inputClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE } from "@/lib/action-state";
import type { TwoFactorStatus } from "@/lib/admin-totp";
import {
  cancelTwoFactorAction,
  confirmTwoFactorAction,
  disableTwoFactorAction,
  startTwoFactorAction,
  type TwoFactorState,
} from "./actions";

const EMPTY: TwoFactorState = EMPTY_ACTION_STATE;

/**
 * All three steps of two-step sign-in in one client component, deliberately.
 *
 * The recovery codes exist in exactly one place -- the return value of the
 * action that generated them -- and the server render that arrives with that
 * value already says two-step sign-in is on. Splitting the steps into a
 * component per state would unmount the form holding the codes at the very
 * moment they were produced, and nobody would ever see them.
 */
export function TwoFactorPanel({
  status,
  uri,
}: {
  status: TwoFactorStatus;
  /** The otpauth:// link for a pending enrolment, for a phone to follow. */
  uri: string | null;
}) {
  const [confirmState, confirmAction] = useActionState(
    confirmTwoFactorAction,
    EMPTY,
  );
  const [disableState, disableAction] = useActionState(
    disableTwoFactorAction,
    EMPTY_ACTION_STATE,
  );

  const codes = confirmState.recoveryCodes;

  return (
    <div className="flex flex-col gap-5">
      {status.broken ? (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          This account&rsquo;s authenticator key cannot be read any more, which
          happens when SESSION_SECRET is changed. Your recovery codes still
          work: sign in with one, then set this up again.
        </p>
      ) : null}

      {/* Outside the branches below: a successful confirm flips the panel to
       * its "on" state in the same render, so a message left inside the
       * enrolment form would be unmounted before anybody read it. */}
      <FormMessage ok={confirmState.ok} message={confirmState.message} />

      {codes ? <RecoveryCodes codes={codes} /> : null}

      {status.enabled ? (
        <form action={disableAction} className="flex flex-col gap-4">
          <FormMessage ok={disableState.ok} message={disableState.message} />

          {!codes ? (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {/* One template literal rather than text beside an expression:
               * React splits adjacent text nodes with a marker comment, and
               * the sentence stops being one string in the markup. */}
              {`On since ${status.enabledAt?.slice(0, 10) ?? "today"}.`}{" "}
              {status.recoveryLeft > 0 ? (
                `${status.recoveryLeft} recovery ${status.recoveryLeft === 1 ? "code" : "codes"} left.`
              ) : (
                <strong className="font-medium text-amber-700 dark:text-amber-300">
                  No recovery codes left &mdash; lose the phone and an owner has
                  to turn this off for you.
                </strong>
              )}
            </p>
          ) : null}

          <Field
            label="Code"
            htmlFor="off-code"
            hint="Six digits from the app, or a recovery code."
          >
            <input
              id="off-code"
              name="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              maxLength={30}
              className={inputClass}
            />
          </Field>

          <div>
            <SubmitButton
              variant="danger"
              pendingLabel="Turning off..."
              confirm="Turn two-step sign-in off? Your password alone will get in after this."
            >
              Turn off
            </SubmitButton>
          </div>
        </form>
      ) : status.pendingSecret ? (
        <div className="flex flex-col gap-5">
          <ol className="list-decimal space-y-2 pl-5 text-sm text-zinc-600 dark:text-zinc-400">
            <li>
              Open your authenticator app &mdash; Google Authenticator, Authy,
              Microsoft Authenticator or a password manager will all do.
            </li>
            <li>
              Add an account by entering a setup key, and paste the key below
              into it.
            </li>
            <li>Type the six digits it shows you here, and save.</li>
          </ol>

          <Field
            label="Setup key"
            htmlFor="setup-key"
            hint="Treat it like a password: anybody who has it can make your codes."
          >
            <input
              id="setup-key"
              readOnly
              value={status.pendingSecret}
              // Select-all on focus: this is here to be copied, and nothing
              // else on the page wants a 32-character string selected by hand.
              onFocus={(event) => event.currentTarget.select()}
              className={`${inputClass} font-mono tracking-wider`}
            />
          </Field>

          {uri ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              On a phone,{" "}
              <a href={uri} className="underline">
                open it in your authenticator app
              </a>{" "}
              instead of typing it.
            </p>
          ) : null}

          <form action={confirmAction} className="flex flex-col gap-4">
            <Field label="Code from the app" htmlFor="setup-code">
              <input
                id="setup-code"
                name="code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                maxLength={10}
                className={inputClass}
              />
            </Field>

            <div className="flex gap-2">
              <SubmitButton pendingLabel="Checking...">
                Turn on two-step sign-in
              </SubmitButton>
            </div>
          </form>

          <form action={cancelTwoFactorAction}>
            <SubmitButton variant="secondary" pendingLabel="Discarding...">
              Start over with a new key
            </SubmitButton>
          </form>
        </div>
      ) : (
        <form action={startTwoFactorAction} className="flex flex-col gap-4">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Off. Signing in needs only your password.
          </p>
          <div>
            <SubmitButton pendingLabel="Starting...">
              Set up two-step sign-in
            </SubmitButton>
          </div>
        </form>
      )}
    </div>
  );
}

/**
 * Shown once, immediately after the codes are made, because only their hashes
 * are stored and nothing can print them again.
 */
function RecoveryCodes({ codes }: { codes: string[] }) {
  return (
    <div className="rounded-lg border border-green-300 bg-green-50 p-4 dark:border-green-900 dark:bg-green-950">
      <h3 className="text-sm font-semibold text-green-900 dark:text-green-200">
        Your recovery codes
      </h3>
      <p className="mt-1 text-xs text-green-800 dark:text-green-300">
        Print them, or put them where you keep your passwords. Each one signs
        you in once if your phone is lost, and they are not shown again.
      </p>
      <ul className="mt-3 grid grid-cols-2 gap-1.5 font-mono text-sm text-green-900 dark:text-green-100">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
    </div>
  );
}
