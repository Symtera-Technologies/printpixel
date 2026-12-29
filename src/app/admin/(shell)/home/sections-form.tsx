"use client";

import { useActionState } from "react";
import { FormMessage, inputClass, labelClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";
import type { HomeSection } from "@/lib/home";
import { HERO_SIZE_OPTIONS, type HeroSize } from "@/lib/hero-size";

export function SectionsForm({
  action,
  sections,
  heroSize,
  options,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  sections: Record<HomeSection, boolean>;
  heroSize: HeroSize;
  options: { key: HomeSection; label: string; hint: string }[];
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormMessage ok={state.ok} message={state.message} />

      <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
        {options.map((option) => (
          <li key={option.key} className="py-3">
            <label className="flex items-start gap-3">
              <input
                name={option.key}
                type="checkbox"
                defaultChecked={sections[option.key]}
                className="mt-0.5 size-4 rounded border-zinc-300 dark:border-zinc-700"
              />
              <span>
                <span className={labelClass}>{option.label}</span>
                <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                  {option.hint}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>

      <div className="flex flex-col gap-1.5">
        <label className={labelClass} htmlFor="heroSize">
          Banner size
        </label>
        <select
          id="heroSize"
          name="heroSize"
          defaultValue={heroSize}
          className={inputClass}
        >
          {HERO_SIZE_OPTIONS.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label} &mdash; {option.hint}
            </option>
          ))}
        </select>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Applies to the banner whether the slider is on or off, so the top of
          the page keeps its shape either way.
        </p>
      </div>

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        Turning a section off keeps its content &mdash; switch it back on and the
        copy is still there. A section with nothing to show is hidden
        automatically.
      </p>

      <div>
        <SubmitButton pendingLabel="Saving...">Save sections</SubmitButton>
      </div>
    </form>
  );
}
