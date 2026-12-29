"use client";

import { useActionState } from "react";
import { Field, FormMessage, inputClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";
import { ORDER_UNITS_MAX, PRODUCT_QTY_MAX } from "@/lib/validation";

type Action = (
  previous: ActionState,
  formData: FormData,
) => Promise<ActionState>;

export type StoreSettingsFormValues = {
  name: string;
  tagline: string;
  currency: string;
  locale: string;
  country: string;
  supportEmail: string;
  phone: string;
  address: string;
  whatsappNumber: string;
  whatsappMessage: string;
  /** Major units, as typed: "5.99". */
  shippingFlat: string;
  shippingFreeThreshold: string;
  codNote: string;
  copyrightNote: string;
  pageSize: number;
  logoWidth: number;
};

export function StoreSettingsForm({
  action,
  initial,
}: {
  action: Action;
  initial: StoreSettingsFormValues;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormMessage ok={state.ok} message={state.message} />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Store name" htmlFor="name" error={state.errors?.name}>
          <input
            id="name"
            name="name"
            required
            maxLength={120}
            defaultValue={initial.name}
            className={inputClass}
          />
        </Field>

        <Field label="Tagline" htmlFor="tagline" error={state.errors?.tagline}>
          <input
            id="tagline"
            name="tagline"
            maxLength={200}
            defaultValue={initial.tagline}
            className={inputClass}
          />
        </Field>

        {/* Beside the name and tagline because it belongs with the logo
            uploaded further down this page, not with the catalogue numbers. */}
        <Field
          label="Logo width"
          htmlFor="logoWidth"
          error={state.errors?.logoWidth}
          hint="Pixels across, in the header. 60 to 400. Height follows the image."
        >
          <input
            id="logoWidth"
            name="logoWidth"
            type="number"
            min={60}
            max={400}
            required
            defaultValue={initial.logoWidth}
            className={inputClass}
          />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Currency"
          htmlFor="currency"
          error={state.errors?.currency}
          hint="ISO code, e.g. USD."
        >
          <input
            id="currency"
            name="currency"
            required
            maxLength={3}
            defaultValue={initial.currency}
            className={`${inputClass} uppercase`}
          />
        </Field>

        <Field
          label="Locale"
          htmlFor="locale"
          error={state.errors?.locale}
          hint="Formats prices and dates."
        >
          <input
            id="locale"
            name="locale"
            required
            maxLength={20}
            defaultValue={initial.locale}
            className={inputClass}
          />
        </Field>

        <Field
          label="Country"
          htmlFor="country"
          error={state.errors?.country}
          hint="Where orders ship from."
        >
          <input
            id="country"
            name="country"
            required
            maxLength={2}
            defaultValue={initial.country}
            className={`${inputClass} uppercase`}
          />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Support email"
          htmlFor="supportEmail"
          error={state.errors?.supportEmail}
          hint="Shown in the footer. May be blank."
        >
          <input
            id="supportEmail"
            name="supportEmail"
            type="email"
            maxLength={200}
            defaultValue={initial.supportEmail}
            className={inputClass}
          />
        </Field>

        <Field label="Phone" htmlFor="phone" error={state.errors?.phone}>
          <input
            id="phone"
            name="phone"
            maxLength={40}
            defaultValue={initial.phone}
            className={inputClass}
          />
        </Field>
      </div>

      <Field
        label="Address"
        htmlFor="address"
        error={state.errors?.address}
        hint="Shown in the footer's contact block. One line, or several."
      >
        <textarea
          id="address"
          name="address"
          rows={2}
          maxLength={300}
          defaultValue={initial.address}
          className={inputClass}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="WhatsApp number"
          htmlFor="whatsappNumber"
          error={state.errors?.whatsappNumber}
          hint="Full international number, digits only: 923001234567. Leave empty to hide the WhatsApp button."
        >
          <input
            id="whatsappNumber"
            name="whatsappNumber"
            inputMode="tel"
            maxLength={25}
            placeholder="923001234567"
            defaultValue={initial.whatsappNumber}
            className={inputClass}
          />
        </Field>

        <Field
          label="WhatsApp first message"
          htmlFor="whatsappMessage"
          error={state.errors?.whatsappMessage}
          hint="Prefilled in the customer's chat box. They can edit it before sending."
        >
          <input
            id="whatsappMessage"
            name="whatsappMessage"
            maxLength={300}
            placeholder="Hi! I have a question about"
            defaultValue={initial.whatsappMessage}
            className={inputClass}
          />
        </Field>
      </div>

      <Field
        label="Copyright line"
        htmlFor="copyrightNote"
        error={state.errors?.copyrightNote}
        hint="Footer copyright. Leave empty for the store name and the current year."
      >
        <input
          id="copyrightNote"
          name="copyrightNote"
          maxLength={200}
          defaultValue={initial.copyrightNote}
          className={inputClass}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Flat shipping"
          htmlFor="shippingFlatMinor"
          error={state.errors?.shippingFlatMinor}
          hint="Charged per order."
        >
          <input
            id="shippingFlatMinor"
            name="shippingFlatMinor"
            required
            inputMode="decimal"
            defaultValue={initial.shippingFlat}
            className={inputClass}
          />
        </Field>

        <Field
          label="Free shipping over"
          htmlFor="shippingFreeThresholdMinor"
          error={state.errors?.shippingFreeThresholdMinor}
          hint="0 makes every order free."
        >
          <input
            id="shippingFreeThresholdMinor"
            name="shippingFreeThresholdMinor"
            required
            inputMode="decimal"
            defaultValue={initial.shippingFreeThreshold}
            className={inputClass}
          />
        </Field>

        <Field
          label="Products per page"
          htmlFor="pageSize"
          error={state.errors?.pageSize}
          hint="1 to 60."
        >
          <input
            id="pageSize"
            name="pageSize"
            type="number"
            min={1}
            max={60}
            required
            defaultValue={initial.pageSize}
            className={inputClass}
          />
        </Field>
      </div>

      <Field
        label="Cash-on-delivery note"
        htmlFor="codNote"
        error={state.errors?.codNote}
        hint="Shown at checkout, above the place-order button."
      >
        <textarea
          id="codNote"
          name="codNote"
          rows={2}
          maxLength={500}
          defaultValue={initial.codNote}
          className={inputClass}
        />
      </Field>

      <div className="flex gap-2">
        <SubmitButton pendingLabel="Saving...">Save settings</SubmitButton>
      </div>
    </form>
  );
}

export type OrderLimitsFormValues = {
  maxUnitsPerLine: number;
  maxUnitsPerOrder: number;
  /** Major units, as typed. "0.00" leaves the cash ceiling off. */
  maxOrderTotal: string;
};

export function OrderLimitsForm({
  action,
  initial,
}: {
  action: Action;
  initial: OrderLimitsFormValues;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormMessage ok={state.ok} message={state.message} />

      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Units per line"
          htmlFor="maxUnitsPerLine"
          error={state.errors?.maxUnitsPerLine}
          hint={`In one cart line, which is one print job. ${PRODUCT_QTY_MAX} at most. A product whose minimum order is above this cannot be bought.`}
        >
          <input
            id="maxUnitsPerLine"
            name="maxUnitsPerLine"
            type="number"
            min={1}
            max={PRODUCT_QTY_MAX}
            required
            defaultValue={initial.maxUnitsPerLine}
            className={inputClass}
          />
        </Field>

        <Field
          label="Units per order"
          htmlFor="maxUnitsPerOrder"
          error={state.errors?.maxUnitsPerOrder}
          hint={`Across every line. ${ORDER_UNITS_MAX} at most.`}
        >
          <input
            id="maxUnitsPerOrder"
            name="maxUnitsPerOrder"
            type="number"
            min={1}
            max={ORDER_UNITS_MAX}
            required
            defaultValue={initial.maxUnitsPerOrder}
            className={inputClass}
          />
        </Field>

        <Field
          label="Order value ceiling"
          htmlFor="maxOrderTotalMinor"
          error={state.errors?.maxOrderTotalMinor}
          hint="0 turns it off."
        >
          <input
            id="maxOrderTotalMinor"
            name="maxOrderTotalMinor"
            required
            inputMode="decimal"
            defaultValue={initial.maxOrderTotal}
            className={inputClass}
          />
        </Field>
      </div>

      <div className="flex gap-2">
        <SubmitButton pendingLabel="Saving...">Save limits</SubmitButton>
      </div>
    </form>
  );
}
