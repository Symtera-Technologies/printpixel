"use client";

import { useActionState } from "react";
import {
  Field,
  FormMessage,
  inputClass,
  labelClass,
} from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { RichTextField } from "@/components/admin/rich-text-field";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";
import { PRODUCT_QTY_MAX, PRODUCT_STATUSES } from "@/lib/validation";

export type ProductDetailsValues = {
  name: string;
  slug: string;
  shortDesc: string;
  description: string;
  status: string;
  isFeatured: boolean;
  categoryId: string;
  extraCategoryIds: string[];
  brandId: string;
  seoTitle: string;
  seoDesc: string;
  headlineColor: string;
  trackInventory: boolean;
  maxPerOrder: number;
};

export function ProductDetailsForm({
  action,
  initial,
  categories,
  brands,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  initial: ProductDetailsValues;
  categories: { id: string; name: string }[];
  brands: { id: string; name: string }[];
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
          defaultValue={initial.name}
          className={inputClass}
        />
      </Field>

      <Field
        label="Slug"
        htmlFor="slug"
        error={state.errors?.slug}
        hint="The storefront URL. Changing it breaks existing links."
      >
        <input
          id="slug"
          name="slug"
          defaultValue={initial.slug}
          className={inputClass}
        />
      </Field>

      <RichTextField
        label="Short description"
        name="shortDesc"
        rows={4}
        defaultValue={initial.shortDesc}
        error={state.errors?.shortDesc}
        hint="Shown beside the price, above Add to basket. A line of text, or a small table of ingredients."
      />

      <RichTextField
        label="Description"
        name="description"
        rows={14}
        defaultValue={initial.description}
        error={state.errors?.description}
        hint="The full description, shown below the images in the Description tab."
      />

      <Field
        label="Title colour"
        htmlFor="headlineColor"
        error={state.errors?.headlineColor}
        hint="The product name's colour on the storefront. Leave empty to follow the theme's accent colour."
      >
        <div className="flex items-center gap-2">
          <input
            id="headlineColor"
            name="headlineColor"
            defaultValue={initial.headlineColor}
            placeholder="#c2410c"
            spellCheck={false}
            className={`${inputClass} font-mono`}
            onChange={(event) => {
              const swatch = event.currentTarget
                .closest("div")
                ?.querySelector<HTMLInputElement>('input[type="color"]');
              if (swatch && /^#[0-9a-fA-F]{6}$/.test(event.currentTarget.value)) {
                swatch.value = event.currentTarget.value;
              }
            }}
          />
          {/* Unnamed on purpose: the text box is what gets submitted, so an
              empty value stays empty rather than being forced to a colour. */}
          <input
            type="color"
            aria-label="Pick the title colour"
            defaultValue={initial.headlineColor || "#000000"}
            className="h-9 w-12 shrink-0 cursor-pointer rounded-md border border-slate-300 bg-white p-1"
            onChange={(event) => {
              const text = event.currentTarget
                .closest("div")
                ?.querySelector<HTMLInputElement>("#headlineColor");
              if (text) text.value = event.currentTarget.value;
            }}
          />
        </div>
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Status" htmlFor="status" error={state.errors?.status}>
          <select
            id="status"
            name="status"
            defaultValue={initial.status}
            className={inputClass}
          >
            {PRODUCT_STATUSES.map((value) => (
              <option key={value} value={value}>
                {value.charAt(0) + value.slice(1).toLowerCase()}
              </option>
            ))}
          </select>
        </Field>

        <Field
          label="Main category"
          htmlFor="categoryId"
          error={state.errors?.categoryId}
          hint="Used for the breadcrumb and the related-products row."
        >
          <select
            id="categoryId"
            name="categoryId"
            defaultValue={initial.categoryId}
            className={inputClass}
          >
            <option value="">Uncategorised</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {/*
       * Checkboxes rather than a multi-select: a <select multiple> needs a
       * ctrl-click to add a second value and silently drops the rest if you
       * miss, which is a bad way to find out your product left a category.
       *
       * Ticking the main category here is harmless -- the action dedupes --
       * so the two controls do not have to be reasoned about together.
       */}
      {categories.length > 0 ? (
        <Field
          label="Also in"
          error={state.errors?.extraCategoryIds}
          hint="The product is listed on every category page ticked here, as well as its main one."
        >
          <div className="flex flex-wrap gap-x-5 gap-y-2.5">
            {categories.map((category) => (
              <label
                key={category.id}
                className="flex items-center gap-2 text-sm"
              >
                <input
                  type="checkbox"
                  name="extraCategoryIds"
                  value={category.id}
                  defaultChecked={initial.extraCategoryIds.includes(category.id)}
                  className="size-4 rounded border-zinc-300 dark:border-zinc-700"
                />
                {category.name}
              </label>
            ))}
          </div>
        </Field>
      ) : null}

      <Field
        label="Brand"
        htmlFor="brandId"
        error={state.errors?.brandId}
        hint={
          brands.length === 0
            ? "No brands yet. Add one under Brands and it will appear here."
            : "Shown on the card and the product page, and used as the brand in search markup."
        }
      >
        <select
          id="brandId"
          name="brandId"
          defaultValue={initial.brandId}
          className={inputClass}
        >
          <option value="">No brand</option>
          {brands.map((brand) => (
            <option key={brand.id} value={brand.id}>
              {brand.name}
            </option>
          ))}
        </select>
      </Field>

      <label className="flex items-center gap-2">
        <input
          name="isFeatured"
          type="checkbox"
          defaultChecked={initial.isFeatured}
          className="size-4 rounded border-zinc-300 dark:border-zinc-700"
        />
        <span className={labelClass}>Feature on the home page</span>
      </label>

      <fieldset className="mt-2 flex flex-col gap-4 border-t border-zinc-200 pt-4 dark:border-zinc-800">
        <legend className="sr-only">Stock and order limits</legend>

        <label className="flex items-start gap-2">
          <input
            name="trackInventory"
            type="checkbox"
            defaultChecked={initial.trackInventory}
            className="mt-0.5 size-4 rounded border-zinc-300 dark:border-zinc-700"
          />
          <span>
            <span className={labelClass}>Track stock for this product</span>
            <span className="block text-xs text-zinc-500 dark:text-zinc-400">
              Leave this off for something made to order: it never sells out,
              and ordering it takes nothing off the variants&rsquo; stock.
            </span>
          </span>
        </label>

        <Field
          label="Maximum per order"
          htmlFor="maxPerOrder"
          error={state.errors?.maxPerOrder}
          hint="Units of this product one order may hold. 0 means only the store-wide limit applies."
        >
          <input
            id="maxPerOrder"
            name="maxPerOrder"
            type="number"
            min={0}
            max={PRODUCT_QTY_MAX}
            step={1}
            defaultValue={initial.maxPerOrder}
            className={inputClass}
          />
        </Field>
      </fieldset>

      <fieldset className="mt-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
        <legend className="sr-only">Search engine listing</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="SEO title"
            htmlFor="seoTitle"
            error={state.errors?.seoTitle}
          >
            <input
              id="seoTitle"
              name="seoTitle"
              maxLength={200}
              defaultValue={initial.seoTitle}
              className={inputClass}
            />
          </Field>
          <Field
            label="SEO description"
            htmlFor="seoDesc"
            error={state.errors?.seoDesc}
          >
            <input
              id="seoDesc"
              name="seoDesc"
              maxLength={500}
              defaultValue={initial.seoDesc}
              className={inputClass}
            />
          </Field>
        </div>
      </fieldset>

      <div>
        <SubmitButton pendingLabel="Saving...">Save details</SubmitButton>
      </div>
    </form>
  );
}
