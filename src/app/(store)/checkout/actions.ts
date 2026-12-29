"use server";

import { redirect } from "next/navigation";
import { refresh, updateTag } from "next/cache";
import { getCurrentMember } from "@/lib/members";
import { placeOrder, type OrderQuote } from "@/lib/orders";
import { TAGS } from "@/lib/cache-tags";
import { CheckoutSchema, fieldErrors } from "@/lib/validation";
import { failed, type ActionState } from "@/lib/action-state";

/** FormData is read here so absent fields become "" in one obvious place. */
function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

/**
 * A quoted amount from the form. Junk becomes -1, which can never equal a
 * real total, so a mangled field fails the comparison instead of passing it.
 */
function quotedMinor(formData: FormData, name: string): number {
  const raw = field(formData, name).trim();
  if (!/^\d{1,12}$/.test(raw)) return -1;
  return Number(raw);
}

function quoteFromForm(formData: FormData): OrderQuote {
  return {
    subtotalMinor: quotedMinor(formData, "quotedSubtotalMinor"),
    shippingMinor: quotedMinor(formData, "quotedShippingMinor"),
    totalMinor: quotedMinor(formData, "quotedTotalMinor"),
    lines: field(formData, "quotedLines"),
  };
}

/**
 * Places the order.
 *
 * The form supplies delivery details and the quote it was rendered with. The
 * quote is compared, never used: every figure written to the order is read
 * from the cart cookie and the database inside placeOrder(). So the hidden
 * totals cannot be used to buy at a price of one's choosing -- a changed one
 * simply stops matching, and the order is refused with the real price on
 * screen.
 */
export async function placeOrderAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = CheckoutSchema.safeParse({
    customerName: field(formData, "customerName"),
    email: field(formData, "email"),
    phone: field(formData, "phone"),
    address1: field(formData, "address1"),
    address2: field(formData, "address2"),
    city: field(formData, "city"),
    state: field(formData, "state"),
    postalCode: field(formData, "postalCode"),
    country: field(formData, "country"),
    notes: field(formData, "notes"),
  });

  if (!parsed.success) {
    return failed(
      "Check the highlighted fields and try again.",
      fieldErrors(parsed.error),
    );
  }

  // Who is signed in, if anybody. Read here rather than inside placeOrder()
  // because lib/members.ts imports lib/orders.ts, and a cycle between them
  // would be a worse problem than passing one argument.
  const member = await getCurrentMember();

  const result = await placeOrder(
    parsed.data,
    quoteFromForm(formData),
    member?.id ?? null,
  );
  if (!result.ok) {
    // The refusal is usually a price, a stock level or the cart itself having
    // moved. Re-render so the page shows the new figures and the form carries
    // the new quote; otherwise the same stale quote is refused for ever.
    refresh();
    return failed(result.message);
  }

  // Stock just dropped. The listings and product pages read it from cached
  // reads, so without this a sold-out product keeps advertising itself.
  updateTag(TAGS.products);
  for (const slug of result.slugs) updateTag(TAGS.product(slug));

  // Redirect rather than render: it keeps a refresh of the confirmation from
  // looking like a second submission, and the receipt has its own URL.
  redirect(`/order/${result.number}`);
}
