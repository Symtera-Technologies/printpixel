"use server";

import { refresh } from "next/cache";
import { requireOwner, type CurrentAdmin } from "@/lib/auth";
import { recordIfDone } from "@/lib/activity";
import {
  clearAdminTwoFactor,
  createAdmin,
  renameAdmin,
  resetAdminPassword,
  setAdminActive,
  setAdminRole,
  type AdminResult,
} from "@/lib/admins";
import {
  ADMIN_ROLES,
  AdminCreateSchema,
  AdminDetailsSchema,
  AdminPasswordSchema,
  fieldErrors,
} from "@/lib/validation";
import { failed, succeeded, type ActionState } from "@/lib/action-state";

/**
 * Managing admins is owner-only, and `requireOwner()` throws rather than
 * redirects: these are reachable by direct POST, and a staff account that
 * reached this line did not come from the UI.
 *
 * The rules themselves (last owner, own role, own account) live in
 * lib/admins.ts, because they have to hold whoever calls them.
 */

function toState(result: AdminResult): ActionState {
  return result.ok
    ? succeeded(result.message)
    : failed(result.message, result.errors);
}

/**
 * Every action in this file goes through here, so who gained a role, lost
 * access or had a password reset for them is on the record without six call
 * sites remembering to say so. `null` for the admin being created: there is no
 * id yet, and the message names them.
 */
function logged(
  actor: CurrentAdmin,
  id: string | null,
  result: AdminResult,
): Promise<ActionState> {
  return recordIfDone(toState(result), {
    actor,
    entity: "admin",
    entityId: id,
  });
}

export async function createAdminAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const acting = await requireOwner();

  const parsed = AdminCreateSchema.safeParse({
    name: String(formData.get("name") ?? ""),
    email: String(formData.get("email") ?? ""),
    role: String(formData.get("role") ?? "STAFF"),
    password: String(formData.get("password") ?? ""),
  });

  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  return logged(acting, null, await createAdmin(parsed.data));
}

export async function updateAdminAction(
  id: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const acting = await requireOwner();

  const parsed = AdminDetailsSchema.safeParse({
    name: String(formData.get("name") ?? ""),
    email: String(formData.get("email") ?? ""),
  });

  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  return logged(acting, id, await renameAdmin(id, parsed.data));
}

export async function setAdminRoleAction(
  id: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const acting = await requireOwner();

  const role = ADMIN_ROLES.find((value) => value === formData.get("role"));
  if (!role) return failed("That is not a role.");

  return logged(acting, id, await setAdminRole(id, role, acting.id));
}

export async function setAdminActiveAction(
  id: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const acting = await requireOwner();

  const isActive = formData.get("isActive") === "true";
  return logged(acting, id, await setAdminActive(id, isActive, acting.id));
}

export async function resetAdminPasswordAction(
  id: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const acting = await requireOwner();

  const parsed = AdminPasswordSchema.safeParse({
    password: String(formData.get("password") ?? ""),
  });

  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  return logged(acting, id, await resetAdminPassword(id, parsed.data.password));
}

/**
 * The target comes from the form rather than from a bound argument, which is
 * safe here and nowhere else in this file: the acting admin is an owner, the
 * only thing this does is take a protection away from somebody who is already
 * theirs to manage, and clearAdminTwoFactor refuses the one id that would
 * matter -- their own.
 */
export async function clearAdminTwoFactorAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const acting = await requireOwner();
  const id = String(formData.get("id") ?? "");
  const result = await clearAdminTwoFactor(id, acting.id);
  // The badge and this card both read the row, and neither is cached.
  refresh();
  return logged(acting, id, result);
}
