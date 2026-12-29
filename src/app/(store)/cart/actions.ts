"use server";

import { refresh } from "next/cache";
import {
  addToCart,
  clearCart,
  removeLine,
  setLineQty,
  type PrintUpload,
} from "@/lib/cart";
import { failed, succeeded, type ActionState } from "@/lib/action-state";

/**
 * Cart mutations.
 *
 * Nothing here calls updateTag: a cart is read uncached, so there is no tag to
 * update. Each action ends in refresh() instead. Without it Next skips the
 * re-render that follows an action, and the cart would say "Quantity updated."
 * over the old quantity, the old total and the old header badge.
 *
 * Every action re-derives the cart from the cookie rather than trusting a cart
 * id from the form. The only id a form may carry is the line being changed, and
 * lib/cart.ts scopes that lookup to the cookie's cart.
 */

/** Reads a quantity field, treating junk as "no number given". */
function readQty(formData: FormData, fallback: number): number {
  const raw = formData.get("qty");
  if (typeof raw !== "string" || raw.trim() === "") return fallback;
  const parsed = Number(raw.trim());
  return Number.isFinite(parsed) ? Math.trunc(parsed) : -1;
}

/**
 * The add-to-cart form.
 *
 * Fields: `variantId`, `qty`, `notes`, and for each side of a product that is
 * printed to order, `art.<side>` (a file) with `area.<side>` (the id of the
 * print area it goes on). This only collects them. Which sides exist, whether
 * an area belongs to this product, the minimum quantity and what the files
 * really are get decided in lib/cart.ts, from the database.
 *
 * A file input left empty still posts an entry -- no name, no bytes -- so an
 * empty file is "no artwork for this side", not an upload to refuse.
 *
 * A refusal about one field comes back under that field's name in `errors` as
 * well as in `message`, so the form can point at it.
 */
export async function addToCartAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const variantId = formData.get("variantId");
  if (typeof variantId !== "string" || variantId === "") {
    return failed("Pick an option first.");
  }

  const notes = formData.get("notes");

  const uploads = new Map<string, PrintUpload>();
  for (const [name, value] of formData.entries()) {
    if (!name.startsWith("art.") || typeof value === "string") continue;
    if (value.size === 0) continue;

    const side = name.slice("art.".length);
    const area = formData.get(`area.${side}`);
    const upload = uploads.get(side) ?? {
      side,
      areaId: typeof area === "string" ? area : "",
      files: [],
    };
    upload.files.push(value);
    uploads.set(side, upload);
  }

  // A missing quantity means one: the field is a convenience, not a gate. For
  // a product with a minimum run that is refused, with the minimum in the
  // message.
  const result = await addToCart(variantId, readQty(formData, 1), {
    notes: typeof notes === "string" ? notes : "",
    uploads: [...uploads.values()],
  });
  if (result.ok) {
    refresh();
    return succeeded(result.message);
  }
  return failed(
    result.message,
    result.field ? { [result.field]: result.message } : undefined,
  );
}

export async function updateQtyAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const itemId = formData.get("itemId");
  if (typeof itemId !== "string" || itemId === "") {
    return failed("That item is no longer in your cart.");
  }

  const result = await setLineQty(itemId, readQty(formData, -1));
  // Refused or not: a refusal is often the cart having moved under the page.
  refresh();
  return result.ok ? succeeded(result.message) : failed(result.message);
}

/**
 * Bound to a line id at render time, so the form carries no quantity to parse.
 * Returns nothing: when it works the line vanishes, which is the feedback.
 */
export async function removeFromCartAction(itemId: string): Promise<void> {
  await removeLine(itemId);
  refresh();
}

export async function clearCartAction(): Promise<void> {
  await clearCart();
  refresh();
}
