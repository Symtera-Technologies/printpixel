"use server";

import { failed, succeeded, type ActionState } from "@/lib/action-state";
import { createQuoteRequest } from "@/lib/quotes";
import { fieldErrors, QuoteSchema } from "@/lib/validation";

const FIELDS = [
  "product",
  "quantity",
  "city",
  "neededBy",
  "details",
  "name",
  "phone",
  "email",
] as const;

const SENT =
  "Thank you. Your request is with us, and we will get back to you with a price.";

/**
 * The quote form on /p/custom-quote.
 *
 * This only reads the form. The budget, the artwork and the write are in
 * lib/quotes.ts, so a second way in could not skip any of them.
 */
export async function requestQuoteAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  // A box no person sees. A script that fills every input is thanked like
  // everybody else, and nothing is saved.
  if (String(formData.get("subject") ?? "") !== "") return succeeded(SENT);

  const parsed = QuoteSchema.safeParse(
    Object.fromEntries(
      FIELDS.map((name) => [name, String(formData.get(name) ?? "").trim()]),
    ),
  );
  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  const file = formData.get("artwork");
  const result = await createQuoteRequest(
    parsed.data,
    file instanceof File && file.size > 0 ? file : null,
  );
  return result.ok ? succeeded(SENT) : failed(result.message, result.errors);
}
