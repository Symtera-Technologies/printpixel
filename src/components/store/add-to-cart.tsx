"use client";

import { useActionState } from "react";
import Link from "next/link";
import { addToCartAction } from "@/app/(store)/cart/actions";
import { EMPTY_ACTION_STATE } from "@/lib/action-state";
import { Quantity } from "./customizer/quantity";

/**
 * Add to cart, for a product sold as it is. (One that is printed to order
 * goes through components/store/customizer instead.)
 *
 * A real <form> around a Server Action, so it submits and reports back with
 * scripting switched off: the POST response is the re-rendered page, message
 * and all. With scripting on, the same code path gives a pending state and
 * leaves the page in place.
 *
 * `min` is the product's minimum order and `max` the server's view of what
 * can be bought -- stock, capped by the per-line limit. The action re-checks
 * both anyway, because the stock shown on this page came from a cached read.
 */
export function AddToCartForm({
  variantId,
  min,
  max,
  soldOut,
  label,
}: {
  variantId: string;
  min: number;
  max: number;
  soldOut: boolean;
  /** Variant name, for the button's accessible name on a page of many buttons. */
  label: string;
}) {
  const [state, formAction, pending] = useActionState(
    addToCartAction,
    EMPTY_ACTION_STATE,
  );

  // Sold out says so in the availability line above; nothing to add here.
  if (soldOut) return null;

  if (max < min) {
    return (
      <p className="text-ink-soft">
        Only {max} can be ordered, which is under the minimum order of {min}.
      </p>
    );
  }

  return (
    <form action={formAction} className="space-y-6">
      <input type="hidden" name="variantId" value={variantId} />

      <div className="space-y-3">
        <label htmlFor="cart-qty" className="block font-bold text-ink">
          Quantity
        </label>
        <Quantity id="cart-qty" min={min} max={max} />
        <p className="text-[.9375rem] text-ink-soft">
          {min > 1 ? `Minimum order ${min}. ` : ""}Up to {max.toLocaleString("en")} in one order.
        </p>
      </div>

      <button
        type="submit"
        disabled={pending}
        aria-label={`Add ${label} to cart`}
        className="btn w-full"
      >
        {pending ? "Adding to cart..." : "Add to cart"}
      </button>

      <div aria-live="polite">
        {state.message ? (
          <p
            className={`ring-k px-4 py-3 font-medium text-black ${state.ok ? "bg-cyan" : "bg-magenta"}`}
          >
            {state.message}{" "}
            {state.ok ? (
              <Link href="/cart" className="font-bold underline underline-offset-2">
                View cart
              </Link>
            ) : null}
          </p>
        ) : null}
      </div>
    </form>
  );
}
