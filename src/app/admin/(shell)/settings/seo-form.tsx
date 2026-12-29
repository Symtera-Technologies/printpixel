"use client";

import { useActionState } from "react";
import { Field, FormMessage, inputClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";

type Action = (
  previous: ActionState,
  formData: FormData,
) => Promise<ActionState>;

export type SeoFormValues = {
  twitterHandle: string;
  /** One profile URL per line, which is how the textarea takes them. */
  sameAs: string;
  googleVerification: string;
  bingVerification: string;
  allowAiCrawlers: boolean;
  returnDays: number;
  deliveryMinDays: number;
  deliveryMaxDays: number;
};

/**
 * The handful of facts that cannot be derived from the catalogue.
 *
 * Everything else a search engine or an assistant is told -- titles,
 * descriptions, breadcrumbs, prices, stock, the FAQ, the sitemap -- is
 * generated from products and settings the shop already keeps. These are the
 * leftovers: things only the owner knows, like which social profiles are
 * genuinely theirs and how long a return is allowed.
 *
 * Blank is a real answer here. A blank delivery window publishes no delivery
 * estimate at all, which is correct for a shop that has not decided on one.
 */
export function SeoSettingsForm({
  action,
  initial,
}: {
  action: Action;
  initial: SeoFormValues;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormMessage ok={state.ok} message={state.message} />

      <Field
        label="Social profiles"
        htmlFor="sameAs"
        error={state.errors?.sameAs}
        hint="One full URL per line: Facebook, Instagram, a marketplace shop. These are what tells a search engine that this shop and those profiles are the same business."
      >
        <textarea
          id="sameAs"
          name="sameAs"
          rows={4}
          defaultValue={initial.sameAs}
          placeholder="https://instagram.com/yourshop"
          className={`${inputClass} font-mono text-xs`}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="X / Twitter handle"
          htmlFor="twitterHandle"
          error={state.errors?.twitterHandle}
          hint="Credits the shop when a link is shared."
        >
          <input
            id="twitterHandle"
            name="twitterHandle"
            maxLength={16}
            placeholder="@yourshop"
            defaultValue={initial.twitterHandle}
            className={inputClass}
          />
        </Field>

        <Field
          label="Google verification"
          htmlFor="googleVerification"
          error={state.errors?.googleVerification}
          hint="The content= value from Search Console."
        >
          <input
            id="googleVerification"
            name="googleVerification"
            maxLength={200}
            defaultValue={initial.googleVerification}
            className={`${inputClass} font-mono text-xs`}
          />
        </Field>

        <Field
          label="Bing verification"
          htmlFor="bingVerification"
          error={state.errors?.bingVerification}
          hint="From Bing Webmaster Tools."
        >
          <input
            id="bingVerification"
            name="bingVerification"
            maxLength={200}
            defaultValue={initial.bingVerification}
            className={`${inputClass} font-mono text-xs`}
          />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Delivery from (days)"
          htmlFor="deliveryMinDays"
          error={state.errors?.deliveryMinDays}
          hint="0 for both = no estimate published."
        >
          <input
            id="deliveryMinDays"
            name="deliveryMinDays"
            type="number"
            min={0}
            max={365}
            defaultValue={initial.deliveryMinDays}
            className={inputClass}
          />
        </Field>

        <Field
          label="Delivery by (days)"
          htmlFor="deliveryMaxDays"
          error={state.errors?.deliveryMaxDays}
        >
          <input
            id="deliveryMaxDays"
            name="deliveryMaxDays"
            type="number"
            min={0}
            max={365}
            defaultValue={initial.deliveryMaxDays}
            className={inputClass}
          />
        </Field>

        <Field
          label="Returns window (days)"
          htmlFor="returnDays"
          error={state.errors?.returnDays}
          hint="0 publishes no returns policy."
        >
          <input
            id="returnDays"
            name="returnDays"
            type="number"
            min={0}
            max={365}
            defaultValue={initial.returnDays}
            className={inputClass}
          />
        </Field>
      </div>

      <label className="flex items-start gap-2 text-sm text-zinc-700 dark:text-zinc-300">
        <input
          type="checkbox"
          name="allowAiCrawlers"
          defaultChecked={initial.allowAiCrawlers}
          className="mt-0.5 size-4"
        />
        <span>
          Let AI assistants read the shop. Turning this off tells the named AI
          crawlers to stay out in robots.txt and withdraws /llms.txt. It does
          not affect Google, Bing or anything else that indexes for search.
        </span>
      </label>

      <div>
        <SubmitButton pendingLabel="Saving...">Save search settings</SubmitButton>
      </div>
    </form>
  );
}
