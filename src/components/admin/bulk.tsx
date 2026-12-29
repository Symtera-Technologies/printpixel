"use client";

/**
 * Ticks every box in the form at once.
 *
 * Pure DOM through `form.querySelectorAll` rather than shared state: the
 * checkboxes are rendered on the server, inside a table this component knows
 * nothing about. With scripting off it hides itself, because a "select all"
 * that selects nothing is a trap.
 *
 * `field` is the name of the checkboxes it should reach -- "numbers" on the
 * order queue, "ids" on the product list -- so one component serves both
 * tables without either knowing about the other.
 */
export function SelectAll({
  field,
  label,
}: {
  field: string;
  label: string;
}) {
  return (
    <label className="flex items-center gap-1.5 whitespace-nowrap [.no-js_&]:hidden">
      <input
        type="checkbox"
        aria-label={label}
        onChange={(event) => {
          const form = event.currentTarget.form;
          if (!form) return;
          const checked = event.currentTarget.checked;
          for (const box of form.querySelectorAll<HTMLInputElement>(
            `input[name="${field}"]`,
          )) {
            box.checked = checked;
          }
        }}
        className="size-4 rounded border-zinc-300 dark:border-zinc-700"
      />
      <span className="sr-only">Select all</span>
    </label>
  );
}
