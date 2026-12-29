"use server";

import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin, type CurrentAdmin } from "@/lib/auth";
import { recordActivity, recordIfDone } from "@/lib/activity";
import { TAGS } from "@/lib/cache-tags";
import {
  addOrderNote,
  advanceOrderStatus,
  advanceOrdersInBulk,
  isOrderStatus,
  setOrderPayment,
  setOrderTracking,
  SLIP_BATCH_LIMIT,
  type AdminResult,
} from "@/lib/orders-admin";
import {
  OrderNoteSchema,
  OrderTrackingSchema,
  fieldErrors,
} from "@/lib/validation";
import { failed, succeeded, type ActionState } from "@/lib/action-state";

/**
 * Order fulfilment, from the admin side.
 *
 * Every action calls requireAdmin() itself. A Server Action is reachable by a
 * direct POST whatever the UI renders, so the screen hiding a button is not a
 * control -- and these change stock and money.
 *
 * The admin it returns is passed down to the library, which writes it into the
 * order's event history: "who marked this shipped" is the first question asked
 * when a parcel goes missing.
 *
 * The same moves are copied into the shop-wide activity log. That is not the
 * same record twice: OrderEvent answers "what happened to this order", which
 * is what the order screen and a customer dispute need, and the activity log
 * answers "what has been happening in here", which no per-order timeline can.
 */

/** Cancelling a cart's worth of stock back in makes the storefront stale. */
function invalidate(result: AdminResult): void {
  if (!result.ok || !result.slugs || result.slugs.length === 0) return;
  updateTag(TAGS.products);
  for (const slug of result.slugs) updateTag(TAGS.product(slug));
}

function toState(result: AdminResult): ActionState {
  return result.ok ? succeeded(result.message) : failed(result.message);
}

function logged(
  actor: CurrentAdmin,
  number: string,
  result: AdminResult,
): Promise<ActionState> {
  return recordIfDone(toState(result), {
    actor,
    entity: "order",
    entityId: number,
  });
}

export async function advanceOrderAction(
  number: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  // The target status rides on the submit button, so one form can offer both
  // "mark shipped" and "cancel" without JavaScript choosing between them.
  const next = String(formData.get("next") ?? "");
  if (!isOrderStatus(next)) return failed("That is not an order status.");

  const result = await advanceOrderStatus(number, next, admin);
  invalidate(result);
  return logged(admin, number, result);
}

/**
 * The ticked orders, and one thing to do to all of them.
 *
 * One action for both buttons on the bulk bar -- "print their slips" and
 * "move them along" -- because with scripting off a form has exactly one
 * destination, and the pressed button is how the server is told which was
 * meant. Printing redirects to the batch page rather than returning a
 * message: the answer to "print these" is paper, not a sentence.
 */
export async function bulkOrderAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const numbers = [
    ...new Set(
      formData
        .getAll("numbers")
        .map((value) => String(value).trim())
        .filter(Boolean),
    ),
  ];
  if (numbers.length === 0) {
    return failed("Tick the orders you want to work on first.");
  }

  const op = String(formData.get("op") ?? "");

  if (op === "slips") {
    const batch = numbers.slice(0, SLIP_BATCH_LIMIT).map(encodeURIComponent);
    // Outside any try/catch: redirect() works by throwing.
    redirect(`/admin/orders/slips?numbers=${batch.join(",")}`);
  }

  if (!isOrderStatus(op)) return failed("That is not an order status.");

  const { moved, skipped } = await advanceOrdersInBulk(numbers, op, admin);
  const target = op.toLowerCase();

  // Name the ones that did not move, with the reason the server gave. A bulk
  // action that reports "done" while silently dropping half the selection is
  // worse than no bulk action at all.
  const named = skipped
    .slice(0, 3)
    .map((entry) => `${entry.number} (${entry.reason.replace(/\.$/, "")})`)
    .join("; ");
  const rest = skipped.length > 3 ? `, and ${skipped.length - 3} more` : "";
  const left = skipped.length > 0 ? ` ${skipped.length} left alone: ${named}${rest}.` : "";

  if (moved.length === 0) {
    return failed(`Nothing moved to ${target}.${left}`);
  }

  const done = `${moved.length} order${moved.length === 1 ? "" : "s"} moved to ${target}.${left}`;
  // One line for the batch, naming the orders rather than the count: a log
  // entry reading "40 orders moved to shipped" cannot answer which.
  await recordActivity({
    actor: admin,
    entity: "order",
    entityId: moved.length === 1 ? moved[0] : null,
    message: `Moved to ${target}: ${moved.slice(0, 20).join(", ")}${moved.length > 20 ? `, and ${moved.length - 20} more` : ""}.`,
  });
  return succeeded(done);
}

export async function setPaymentAction(
  number: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const next = String(formData.get("payment") ?? "");
  if (next !== "PAID" && next !== "REFUNDED") {
    return failed("That is not a payment status.");
  }

  return logged(admin, number, await setOrderPayment(number, next, admin));
}

/**
 * Saves the courier's details onto the order.
 *
 * Blank fields are a legitimate submission -- clearing them is how a number
 * typed into the wrong order is taken back -- so nothing here refuses an
 * empty form. The URL is the one field validated, because it is rendered as a
 * link on a page the customer reads.
 */
export async function setOrderTrackingAction(
  number: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const parsed = OrderTrackingSchema.safeParse({
    trackingCarrier: String(formData.get("trackingCarrier") ?? ""),
    trackingNumber: String(formData.get("trackingNumber") ?? ""),
    trackingUrl: String(formData.get("trackingUrl") ?? ""),
  });
  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  return logged(admin, number, await setOrderTracking(number, parsed.data, admin));
}

export async function addOrderNoteAction(
  number: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const parsed = OrderNoteSchema.safeParse({
    message: String(formData.get("message") ?? ""),
  });
  if (!parsed.success) {
    return failed("Check the note.", fieldErrors(parsed.error));
  }

  // Not logged shop-wide: the note is already the order's own history, and
  // repeating it here would fill the log with the thing it is least able to
  // summarise.
  return toState(await addOrderNote(number, parsed.data.message, admin));
}
