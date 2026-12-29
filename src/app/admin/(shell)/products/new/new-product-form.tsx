"use client";

import { useActionState } from "react";
import { Field, FormMessage, inputClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";
import { MOCKUPS, MOCKUP_KEYS } from "@/lib/mockups";
import { PRODUCT_QTY_MAX } from "@/lib/validation";

export function NewProductForm({
  action,
  categories,
  currency,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  categories: { id: string; name: string }[];
  currency: string;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormMessage ok={state.ok} message={state.message} />

      <Field label="Name" htmlFor="name" error={state.errors?.name}>
        <input
          id="name"
          name="name"
          required
          maxLength={200}
          className={inputClass}
        />
      </Field>

      <Field
        label="Category"
        htmlFor="categoryId"
        error={state.errors?.categoryId}
      >
        <select id="categoryId" name="categoryId" className={inputClass}>
          <option value="">Uncategorised</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </select>
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={`Price (${currency})`}
          htmlFor="price"
          error={state.errors?.price}
          hint="e.g. 29.99"
        >
          <input
            id="price"
            name="price"
            required
            inputMode="decimal"
            placeholder="0.00"
            className={inputClass}
          />
        </Field>

        <Field label="Stock" htmlFor="stock" error={state.errors?.stock}>
          <input
            id="stock"
            name="stock"
            type="number"
            min={0}
            defaultValue={0}
            className={inputClass}
          />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Minimum order quantity"
          htmlFor="minOrderQty"
          error={state.errors?.minOrderQty}
          hint="The fewest units a shopper can order in one line. 1 means no minimum."
        >
          <input
            id="minOrderQty"
            name="minOrderQty"
            type="number"
            min={1}
            max={PRODUCT_QTY_MAX}
            step={1}
            defaultValue={1}
            className={inputClass}
          />
        </Field>

        <Field
          label="Mockup"
          htmlFor="mockup"
          error={state.errors?.mockup}
          hint="What shoppers see their artwork on. None means this product takes no artwork."
        >
          <select id="mockup" name="mockup" className={inputClass}>
            <option value="">None</option>
            {MOCKUP_KEYS.map((key) => (
              <option key={key} value={key}>
                {MOCKUPS[key].label}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        The product is created as a draft with one variant. Add sizes or colours
        on the next screen, where a mockup&rsquo;s print areas can be changed
        too, and publish when it is ready.
      </p>

      <div>
        <SubmitButton pendingLabel="Creating...">Create product</SubmitButton>
      </div>
    </form>
  );
}
