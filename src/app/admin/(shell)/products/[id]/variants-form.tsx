"use client";

import { useActionState } from "react";
import { FormMessage, inputClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";

export type VariantRow = {
  id: string;
  label: string;
  sku: string;
  /** Major units, already formatted for an input (e.g. "29.99"). */
  price: string;
  compareAt: string;
  /** Major units, blank when no cost has been recorded. */
  cost: string;
  stock: number;
  lowStockAt: number;
  isActive: boolean;
};

const cellInput = `${inputClass} px-2 py-1.5`;

export function VariantsForm({
  action,
  variants,
  currency,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  variants: VariantRow[];
  currency: string;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  const errorFor = (field: string, id: string) => state.errors?.[`${field}-${id}`];

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormMessage ok={state.ok} message={state.message} />

      <div className="scroll-slim -mx-5 overflow-x-auto px-5">
        <table className="w-full min-w-3xl text-sm">
          <thead className="text-left">
            <tr className="border-b border-zinc-200 dark:border-zinc-800">
              <th className="py-2 pr-3 font-medium text-zinc-600 dark:text-zinc-400">
                Variant
              </th>
              <th className="py-2 pr-3 font-medium text-zinc-600 dark:text-zinc-400">
                SKU
              </th>
              <th className="py-2 pr-3 font-medium text-zinc-600 dark:text-zinc-400">
                Price ({currency})
              </th>
              <th className="py-2 pr-3 font-medium text-zinc-600 dark:text-zinc-400">
                Compare at
              </th>
              {/* Cost sits between the prices and the stock because that is
                  where it is read from: price next to cost is the margin, and
                  cost next to stock is what the shelf is worth. */}
              <th className="py-2 pr-3 font-medium text-zinc-600 dark:text-zinc-400">
                Cost
              </th>
              <th className="py-2 pr-3 font-medium text-zinc-600 dark:text-zinc-400">
                Stock
              </th>
              <th className="py-2 pr-3 font-medium text-zinc-600 dark:text-zinc-400">
                Low at
              </th>
              <th className="py-2 font-medium text-zinc-600 dark:text-zinc-400">
                Active
              </th>
            </tr>
          </thead>
          <tbody>
            {variants.map((variant) => {
              const rowErrors = [
                errorFor("sku", variant.id),
                errorFor("price", variant.id),
                errorFor("compareAt", variant.id),
                errorFor("cost", variant.id),
                errorFor("stock", variant.id),
                errorFor("lowStockAt", variant.id),
              ].filter(Boolean);

              return (
                <tr
                  key={variant.id}
                  className="border-b border-zinc-100 align-top last:border-0 dark:border-zinc-800"
                >
                  <td className="py-2 pr-3">
                    <input type="hidden" name="variantId" value={variant.id} />
                    <span className="font-medium text-zinc-900 dark:text-zinc-100">
                      {variant.label}
                    </span>
                    {variant.stock === 0 ? (
                      <span className="mt-0.5 block text-xs text-red-600 dark:text-red-400">
                        Sold out
                      </span>
                    ) : null}
                    {rowErrors.length > 0 ? (
                      <span className="mt-0.5 block text-xs text-red-600 dark:text-red-400">
                        {rowErrors[0]}
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-3">
                    <input
                      name={`sku-${variant.id}`}
                      defaultValue={variant.sku}
                      required
                      maxLength={64}
                      aria-label={`SKU for ${variant.label}`}
                      className={`${cellInput} w-40`}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <input
                      name={`price-${variant.id}`}
                      defaultValue={variant.price}
                      required
                      inputMode="decimal"
                      aria-label={`Price for ${variant.label}`}
                      className={`${cellInput} w-24`}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <input
                      name={`compareAt-${variant.id}`}
                      defaultValue={variant.compareAt}
                      inputMode="decimal"
                      placeholder="--"
                      aria-label={`Compare-at price for ${variant.label}`}
                      className={`${cellInput} w-24`}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <input
                      name={`cost-${variant.id}`}
                      defaultValue={variant.cost}
                      inputMode="decimal"
                      placeholder="--"
                      aria-label={`Cost for ${variant.label}`}
                      className={`${cellInput} w-24`}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <input
                      name={`stock-${variant.id}`}
                      type="number"
                      min={0}
                      defaultValue={variant.stock}
                      aria-label={`Stock for ${variant.label}`}
                      className={`${cellInput} w-20`}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <input
                      name={`lowStockAt-${variant.id}`}
                      type="number"
                      min={0}
                      defaultValue={variant.lowStockAt}
                      aria-label={`Low stock threshold for ${variant.label}`}
                      className={`${cellInput} w-20`}
                    />
                  </td>
                  <td className="py-3">
                    <input
                      name={`isActive-${variant.id}`}
                      type="checkbox"
                      defaultChecked={variant.isActive}
                      aria-label={`${variant.label} is active`}
                      className="size-4 rounded border-zinc-300 dark:border-zinc-700"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex items-center gap-3">
        <SubmitButton pendingLabel="Saving...">Save variants</SubmitButton>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Inactive variants are hidden from the storefront and excluded from the
          product price range.
        </p>
      </div>
    </form>
  );
}
