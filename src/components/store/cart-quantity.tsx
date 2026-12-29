"use client";

import { useActionState } from "react";
import { updateQtyAction } from "@/app/(store)/cart/actions";
import { EMPTY_ACTION_STATE } from "@/lib/action-state";

/**
 * The quantity field for one cart line.
 *
 * A form per line rather than one form for the whole cart: with scripting off,
 * one form would need a submit button per row anyway, and a single "Update
 * cart" button that silently ignores the other rows is worse than a row that
 * saves itself.
 *
 * The input is keyed on the server's quantity so that a clamp is visible. The
 * action caps a quantity at the stock on hand, and an uncontrolled input would
 * otherwise keep displaying the 50 someone typed next to a line that now says
 * 3; changing the key remounts the field with the number the server kept.
 *
 * `min` is the product's minimum run. The field carries it so the browser can
 * say so before a round trip, and the line under the field says it in words
 * for everyone else; the action refuses a lower number either way. Taking a
 * line out is the Remove button's job, beside this form.
 */
export function CartQuantityForm({
  itemId,
  qty,
  min,
  max,
  label,
  disabled,
}: {
  itemId: string;
  qty: number;
  /** The fewest this line may hold; 1 when the product has no minimum. */
  min: number;
  max: number;
  /** Product name, so the controls have names on a page full of them. */
  label: string;
  disabled: boolean;
}) {
  const [state, formAction, pending] = useActionState(
    updateQtyAction,
    EMPTY_ACTION_STATE,
  );
  const hintId = `qty-hint-${itemId}`;

  return (
    <form action={formAction} className="space-y-1.5">
      <input type="hidden" name="itemId" value={itemId} />
      <label
        htmlFor={`qty-${itemId}`}
        className="block text-sm font-semibold text-ink"
      >
        Quantity<span className="sr-only"> of {label}</span>
      </label>
      <div className="flex items-center gap-3">
        <input
          key={qty}
          id={`qty-${itemId}`}
          name="qty"
          type="number"
          inputMode="numeric"
          min={min}
          max={Math.max(max, qty)}
          step={1}
          defaultValue={qty}
          disabled={disabled}
          aria-describedby={hintId}
          className="min-h-11 w-28 border border-border-subtle bg-surface px-3 text-base text-ink outline-none transition-colors hover:border-ink focus:border-ink disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={pending || disabled}
          aria-label={`Update the quantity of ${label}`}
          className="btn btn--ghost btn--sm"
        >
          {pending ? "Saving..." : "Update"}
        </button>
      </div>
      {min > 1 || state.message ? (
        <p id={hintId} className="max-w-xs text-sm text-ink-soft">
          {min > 1 ? `Minimum ${min}.` : null}
          {state.message ? (
            <span
              role="status"
              className={state.ok ? "block" : "block font-medium text-magenta"}
            >
              {state.message}
            </span>
          ) : null}
        </p>
      ) : null}
    </form>
  );
}
