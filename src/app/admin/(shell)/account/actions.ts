"use server";

import { refresh } from "next/cache";
import {
  beginEnrolment,
  clearTwoFactor,
  confirmEnrolment,
  readTwoFactor,
  spendSecondFactor,
} from "@/lib/admin-totp";
import { requireAdmin } from "@/lib/auth";
import { recordActivity } from "@/lib/activity";
import { rateLimit, resetRateLimit } from "@/lib/rate-limit";
import { failed, succeeded, type ActionState } from "@/lib/action-state";

/**
 * An admin's own sign-in, so every action here is scoped to the account that
 * is signed in -- `requireAdmin()` supplies the id and nothing accepts one.
 * There is no owner path through this file: turning two-step sign-in on means
 * proving a phone has the key, and only the person holding it can do that.
 *
 * Every one of them ends in refresh(). The panel reads its state from the
 * database on each request -- none of it is cached, so there is no tag to
 * update -- and without the refresh the screen would still be offering the
 * button that has just been pressed. The recovery codes survive it: they come
 * back through useActionState, not through the re-render.
 */

/** The recovery codes are returned once, by the action that creates them. */
export type TwoFactorState = ActionState & { recoveryCodes?: string[] };

/** Same budget as the login form's, for the same reason. */
const CODE_LIMIT = 5;
const CODE_WINDOW_MS = 10 * 60 * 1000;

export async function startTwoFactorAction(): Promise<void> {
  const admin = await requireAdmin();
  await beginEnrolment(admin.id);
  refresh();
}

/** Drops a key that was generated but never confirmed. No code to give: there
 *  is nothing protecting the account yet to be got around. */
export async function cancelTwoFactorAction(): Promise<void> {
  const admin = await requireAdmin();
  if ((await readTwoFactor(admin.id)).enabled) return;
  await clearTwoFactor(admin.id);
  refresh();
}

export async function confirmTwoFactorAction(
  _previous: TwoFactorState,
  formData: FormData,
): Promise<TwoFactorState> {
  const admin = await requireAdmin();

  const code = String(formData.get("code") ?? "").trim();
  if (code === "") return failed("Enter the six-digit code from the app.");

  const result = await confirmEnrolment(admin.id, code);
  if (!result.ok) return failed(result.message);

  refresh();
  await recordActivity({
    actor: admin,
    entity: "admin",
    entityId: admin.id,
    message: "Turned two-step sign-in on for their own account.",
  });

  return {
    ...succeeded(
      "Two-step sign-in is on. Save the recovery codes below -- this is the only time they are shown.",
    ),
    recoveryCodes: result.recoveryCodes,
  };
}

/**
 * Turning it off costs a code.
 *
 * Whoever is at the keyboard already has the session, so without this a
 * borrowed laptop could quietly remove the thing protecting the account and
 * leave nothing behind but a password. A recovery code works here too, which
 * is the way out for somebody whose phone is gone.
 */
export async function disableTwoFactorAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const code = String(formData.get("code") ?? "").trim();
  if (code === "") return failed("Enter a code to turn it off.");

  const key = `admin-2fa-off:${admin.id}`;
  if (!rateLimit(key, CODE_LIMIT, CODE_WINDOW_MS).allowed) {
    return failed("Too many codes tried. Wait ten minutes and try again.");
  }

  const factor = await spendSecondFactor(admin.id, code);
  if (factor === "unreadable") {
    return failed(
      "This account's authenticator key cannot be read, so its codes no longer work. Use a recovery code instead.",
    );
  }
  if (factor !== "ok") {
    return failed("That code is not right, or has been used already.");
  }

  resetRateLimit(key);
  await clearTwoFactor(admin.id);
  refresh();

  await recordActivity({
    actor: admin,
    entity: "admin",
    entityId: admin.id,
    message: "Turned two-step sign-in off for their own account.",
  });

  return succeeded(
    "Two-step sign-in is off. Delete the entry from your authenticator app -- its codes and your recovery codes are both dead.",
  );
}
