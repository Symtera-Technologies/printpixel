"use client";

import { useActionState, useState } from "react";
import { loginAction, type LoginState } from "../actions";

const INITIAL: LoginState = {};

export function LoginForm() {
  const [state, formAction, pending] = useActionState(loginAction, INITIAL);

  /**
   * Controlled, which these two have to be: React empties the uncontrolled
   * fields of a form once its action has run, and an account with two-step
   * sign-in posts this form twice -- the second time carrying the code. The
   * password has to still be in it, so it lives in state rather than in the
   * DOM, where the reset would reach it.
   */
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  return (
    <form action={formAction}>
      {state.error ? (
        <p role="alert" className="ui-msg px-3 py-2.5">
          {state.error}
        </p>
      ) : null}

      <label className="adm-field">
        Email
        <input
          name="email"
          type="email"
          required
          autoComplete="username"
          autoFocus
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </label>

      <label className="adm-field">
        Password
        <input
          name="password"
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>

      {/*
       * Only once the password has been accepted, so the form never reveals
       * which accounts have two-step sign-in on. The fields above still hold
       * what was typed, so this second step is one field and one click.
       */}
      {state.needsCode ? (
        <label className="adm-field">
          Authenticator code
          <input
            name="code"
            // Not type="number": a code with a leading zero must survive, and
            // spinner arrows on a one-time code are nonsense.
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            autoFocus
            maxLength={30}
            className="tracking-widest"
          />
          <small>
            Six digits from your authenticator app, or one of your recovery
            codes.
          </small>
        </label>
      ) : null}

      <button type="submit" disabled={pending} className="adm-login-btn">
        {pending ? "Signing in..." : "Sign in"}
      </button>
    </form>
  );
}
