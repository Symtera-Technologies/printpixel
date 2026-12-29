"use client";

import { useId, useState, type ReactNode } from "react";

export type AdminTab = {
  id: string;
  label: string;
  /** Rendered on the server and handed over; may be a Suspense boundary. */
  content: ReactNode;
};

/**
 * Splits a long admin page into tabs.
 *
 * Every panel stays in the document with the inactive ones `hidden`, which is
 * what makes this safe to drop around existing cards: the forms inside keep
 * their state when you look at another tab and come back, a hidden input still
 * submits, and nothing is re-fetched on a switch. Conditional rendering would
 * break all three.
 *
 * The active tab is client state rather than a URL parameter: a save on one of
 * these pages re-renders the server tree without navigating, so the choice
 * survives it, and nobody shares a link to a tab of the settings screen.
 *
 * shortcut: the choice resets on a full page reload, which is only noticeable
 * on an action that redirects. Put it in the URL if that starts to grate.
 */
export function AdminTabs({ tabs }: { tabs: AdminTab[] }) {
  const prefix = useId();
  const [active, setActive] = useState(tabs[0]?.id ?? "");

  if (tabs.length === 0) return null;

  return (
    <div className="flex flex-col gap-6">
      <div
        role="tablist"
        // Wraps rather than scrolls: overflow-x on its own computes overflow-y
        // to auto as well, which puts a stray vertical scrollbar on the strip.
        // Gone with scripting off, where a tab that cannot be pressed is a
        // trap: every panel is shown instead, one under the other.
        className="-mx-3 flex flex-wrap border-b border-zinc-200 [.no-js_&]:hidden dark:border-zinc-800"
      >
        {tabs.map((tab) => {
          const selected = tab.id === active;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`${prefix}-tab-${tab.id}`}
              aria-selected={selected}
              aria-controls={`${prefix}-panel-${tab.id}`}
              onClick={() => setActive(tab.id)}
              className={[
                "-mb-px border-b-2 px-3 pb-2.5 pt-1 text-sm font-medium transition-colors",
                selected
                  ? "border-zinc-900 text-zinc-900 dark:border-zinc-100 dark:text-zinc-50"
                  : "border-transparent text-zinc-500 hover:border-zinc-300 hover:text-zinc-800 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200",
              ].join(" ")}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`${prefix}-panel-${tab.id}`}
          aria-labelledby={`${prefix}-tab-${tab.id}`}
          // A class, not the `hidden` attribute: Tailwind's reset gives that
          // attribute `display: none !important`, which nothing in the
          // utilities layer can lift, and the `.no-js` rule has to lift it --
          // without scripting the first tab would be the only form on the
          // page anybody could reach.
          className={`space-y-6 ${tab.id === active ? "" : "hidden [.no-js_&]:block"}`}
        >
          {tab.content}
        </div>
      ))}
    </div>
  );
}
