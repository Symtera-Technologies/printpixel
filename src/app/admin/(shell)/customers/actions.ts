"use server";

import { requireAdmin, requireOwner } from "@/lib/auth";
import { recordIfDone } from "@/lib/activity";
import {
  deleteUnusedCustomer,
  setCustomerActive,
  sweepUnusedAccounts,
} from "@/lib/customers-admin";
import { AccountSweepSchema, fieldErrors } from "@/lib/validation";
import { failed, succeeded, type ActionState } from "@/lib/action-state";

/**
 * Opening and closing a member account.
 *
 * requireAdmin() rather than requireOwner(): "I cannot sign in" and "please
 * close my account" are telephone calls, and answering the telephone is what
 * staff are for. Nothing here destroys anything -- the orders stay attached
 * and the row outlives the access -- which is the line owner-only is drawn
 * at everywhere else in this admin.
 */
export async function setCustomerActiveAction(
  id: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  // The intent rides on the submit button, so one form offers both moves
  // without JavaScript choosing between them.
  const next = String(formData.get("active") ?? "");
  if (next !== "yes" && next !== "no") {
    return failed("That is not something to do to an account.");
  }

  const result = await setCustomerActive(id, next === "yes");
  return recordIfDone(
    result.ok ? succeeded(result.message) : failed(result.message),
    { actor: admin, entity: "customer", entityId: id },
  );
}

/**
 * Deleting one account that has never bought anything.
 *
 * requireOwner(), not requireAdmin(): unlike closing an account, this destroys
 * a row and cannot be undone from inside the admin, which is the same test
 * that makes sweeping carts and deleting a product an owner's call. It throws
 * rather than redirects, because a Server Action is reachable by direct POST
 * whatever the screen renders -- and the library refuses an account with
 * orders regardless of what this screen offered.
 */
export async function deleteUnusedCustomerAction(
  id: string,
): Promise<ActionState> {
  const admin = await requireOwner();

  const result = await deleteUnusedCustomer(id);
  return recordIfDone(
    result.ok ? succeeded(result.message) : failed(result.message),
    // No entityId: the row it names is gone, so a link would be a dead end.
    { actor: admin, entity: "customer" },
  );
}

/**
 * Clearing out sign-ups that never became customers.
 *
 * The counterpart to sweepCartsAction on the dashboard, and owner-only for the
 * same reason. Accounts with orders are excluded by the query itself, so the
 * threshold is the only thing this screen decides.
 */
export async function sweepUnusedAccountsAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireOwner();

  const parsed = AccountSweepSchema.safeParse({
    days: String(formData.get("days") ?? ""),
  });
  if (!parsed.success) {
    return failed("Check the threshold.", fieldErrors(parsed.error));
  }

  const { days } = parsed.data;
  const { deleted } = await sweepUnusedAccounts(days);

  if (deleted === 0) {
    // Nothing changed, so nothing to log.
    return succeeded(
      `Nothing to clear: no account older than ${days} day${days === 1 ? "" : "s"} is without orders.`,
    );
  }

  return recordIfDone(
    succeeded(
      `Deleted ${deleted} account${deleted === 1 ? "" : "s"} with no orders, created more than ${days} day${days === 1 ? "" : "s"} ago. Their addresses are free again.`,
    ),
    { actor: admin, entity: "customer" },
  );
}
