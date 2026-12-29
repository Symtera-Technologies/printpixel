"use client";

import { useState } from "react";
import { clampQty } from "./logic";

const STEP =
  "js-only grid size-12 place-items-center text-xl font-bold text-ink inset-ring-2 inset-ring-border-subtle hover:inset-ring-ink disabled:text-ink-faint disabled:hover:inset-ring-border-subtle";

/**
 * How many, between the product's minimum order and what one cart line may
 * hold. A plain number field named `qty`, so it posts without scripting and
 * the browser itself refuses a value outside the range; the stepper buttons
 * are the enhancement.
 *
 * The text is kept as typed -- holding "1" at ten while someone is on the way
 * to "150" would fight them -- and brought back inside the range on blur. What
 * is reported upward is always the quantity the cart would accept.
 */
export function Quantity({
  id,
  min,
  max,
  onQty,
}: {
  id: string;
  min: number;
  max: number;
  onQty?: (qty: number) => void;
}) {
  const [text, setText] = useState(String(min));
  const qty = clampQty(Number(text), min, max);

  const set = (next: number) => {
    const held = clampQty(next, min, max);
    setText(String(held));
    onQty?.(held);
  };

  return (
    <div className="flex gap-1">
      <button type="button" aria-label="One fewer" disabled={qty <= min} onClick={() => set(qty - 1)} className={STEP}>
        &minus;
      </button>
      <input
        id={id}
        name="qty"
        type="number"
        inputMode="numeric"
        required
        min={min}
        max={max}
        step={1}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          onQty?.(clampQty(Number(event.target.value), min, max));
        }}
        onBlur={() => set(Number(text))}
        // The steppers replace the browser's own spin buttons.
        className="h-12 w-24 bg-surface text-center text-lg font-bold text-ink inset-ring-2 inset-ring-border-subtle [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
      />
      <button type="button" aria-label="One more" disabled={qty >= max} onClick={() => set(qty + 1)} className={STEP}>
        +
      </button>
    </div>
  );
}
