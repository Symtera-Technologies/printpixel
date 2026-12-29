"use server";

import { redirect } from "next/navigation";
import { lookupOrderReceipt } from "@/lib/orders";
import { failed, type ActionState } from "@/lib/action-state";

/**
 * Proves an order belongs to this browser, and grants the receipt cookie if
 * it does.
 *
 * The real work -- the rate limit, the match, the deliberately identical
 * failure message -- is in lib/orders.ts, so a second caller cannot forget any
 * of it. This action only reads the form.
 */
export async function lookupOrderAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const number = String(formData.get("number") ?? "").trim();
  const contact = String(formData.get("contact") ?? "").trim();

  // Field-level messages for an empty box; everything else gets the one
  // generic refusal, which says nothing about whether the order exists.
  const errors: Record<string, string> = {};
  if (number === "") errors.number = "Enter the order number from your receipt";
  if (contact === "") {
    errors.contact = "Enter the email or phone number you ordered with";
  }
  if (Object.keys(errors).length > 0) {
    return failed("Fill in both fields and try again.", errors);
  }

  const result = await lookupOrderReceipt(number, contact);
  if (!result.ok) return failed(result.message);

  redirect(`/order/${result.number}`);
}
