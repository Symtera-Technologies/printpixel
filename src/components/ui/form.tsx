import type { ReactNode } from "react";
import { clsx } from "clsx";

/**
 * Hand-rolled form primitives rather than a component library. The admin only
 * needs inputs, selects and tables -- no dialogs or popovers -- so plain
 * elements keep the markup progressively enhanceable and the dependency list
 * short.
 *
 * The `ui-*` class at the front of each one is a marker with no styles of its
 * own. The utilities here are the plain version; the storefront and the back
 * office each hang the Print Pixel look on the markers from their own
 * stylesheet (app/brand.css under `.pp`, app/admin/admin.css under `.adm`).
 */

export const inputClass =
  "ui-input w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-zinc-900 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-zinc-400";

export const labelClass =
  "ui-label text-sm font-medium text-zinc-700 dark:text-zinc-300";

export const buttonClass =
  "ui-btn inline-flex items-center justify-center rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";

export const secondaryButtonClass =
  "ui-btn-2 inline-flex items-center justify-center rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800";

export const dangerButtonClass =
  "ui-btn-danger inline-flex items-center justify-center rounded-md border border-red-300 bg-white px-3 py-2 text-sm font-medium text-red-700 transition-colors hover:bg-red-50 disabled:opacity-60 dark:border-red-900 dark:bg-zinc-900 dark:text-red-300 dark:hover:bg-red-950";

export function Card({
  title,
  description,
  children,
  className,
}: {
  title?: string;
  description?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={clsx(
        "ui-card rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900",
        className,
      )}
    >
      {title ? (
        <header className="mb-4">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
            {title}
          </h2>
          {description ? (
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              {description}
            </p>
          ) : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}

export function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className={labelClass}>
        {label}
      </label>
      {children}
      {hint && !error ? (
        <p className="ui-hint text-xs text-zinc-500 dark:text-zinc-400">{hint}</p>
      ) : null}
      {error ? (
        <p className="ui-error text-xs text-red-600 dark:text-red-400">{error}</p>
      ) : null}
    </div>
  );
}

export function FormMessage({
  ok,
  message,
}: {
  ok?: boolean;
  message?: string;
}) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className={clsx(
        "ui-msg rounded-md px-3 py-2 text-sm",
        ok
          ? "ui-msg--ok bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-200"
          : "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-200",
      )}
    >
      {message}
    </p>
  );
}

export function Badge({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "green" | "amber" | "red" | "blue";
  children: ReactNode;
}) {
  const tones = {
    // The one tone that is not a status colour, so it follows the
    // storefront's palette where there is one and the admin's defaults
    // where there is not.
    neutral: "bg-surface text-ink-soft",
    green: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
    amber: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
    red: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
    blue: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  };
  return (
    <span
      className={clsx(
        `ui-badge ui-badge--${tone} inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium`,
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-border-subtle px-4 py-8 text-center text-sm text-ink-faint">
      {children}
    </p>
  );
}
