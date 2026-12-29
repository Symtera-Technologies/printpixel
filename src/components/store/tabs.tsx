"use client";

import { useEffect, useId, useState, type ReactNode } from "react";

/** Event a link elsewhere on the page dispatches to open a particular tab. */
export const SELECT_TAB_EVENT = "store:select-tab";

export type StoreTab = {
  id: string;
  label: string;
  /** Rendered on the server and handed over; may be a Suspense boundary. */
  content: ReactNode;
};

/**
 * The product page's Description / Reviews tabs.
 *
 * Every panel is rendered and kept in the document, with the inactive ones
 * `hidden`. That costs a little markup and buys three things: the reviews are
 * in the HTML for a crawler that does not click, "Read reviews" higher up the
 * page can jump straight to them, and switching tabs never waits on a
 * request. The content arrives already rendered from the server, so this
 * component only decides which panel is visible.
 *
 * Tab state lives here rather than in the URL because a tab is not a
 * different page -- a shared link should open the product, not a tab.
 * `SELECT_TAB_EVENT` is how the rating link up in the header reaches it
 * without either component knowing about the other.
 */
export function Tabs({ tabs }: { tabs: StoreTab[] }) {
  const prefix = useId();
  const [active, setActive] = useState(tabs[0]?.id ?? "");

  // Registers a listener and nothing else: no state is set while the effect
  // runs, only later from the handler.
  useEffect(() => {
    const onSelect = (event: Event) => {
      const wanted = (event as CustomEvent<string>).detail;
      if (typeof wanted === "string" && tabs.some((tab) => tab.id === wanted)) {
        setActive(wanted);
      }
    };
    window.addEventListener(SELECT_TAB_EVENT, onSelect);
    return () => window.removeEventListener(SELECT_TAB_EVENT, onSelect);
  }, [tabs]);

  if (tabs.length === 0) return null;

  // One panel is not a choice: it gets a heading, not a tab to click.
  if (tabs.length === 1) {
    return (
      <section className="space-y-6">
        <h2 className="text-4xl text-ink sm:text-5xl">{tabs[0].label}</h2>
        {tabs[0].content}
      </section>
    );
  }

  return (
    <section className="space-y-8">
      <div
        role="tablist"
        aria-label="Product information"
        className="flex flex-wrap gap-x-8 gap-y-2 border-b border-border-subtle"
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
              // The selected tab is underlined in cyan ink, the way a proof is marked.
              className={[
                "font-display -mb-px min-h-11 border-b-[3px] pb-3 pt-1 text-3xl sm:text-4xl",
                selected
                  ? "border-cyan text-ink"
                  : "border-transparent text-ink-soft hover:text-ink",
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
          hidden={tab.id !== active}
          // tabIndex only on the visible panel, so a hidden one is not a stop
          // on the way through the page with a keyboard.
          tabIndex={tab.id === active ? 0 : undefined}
        >
          {tab.content}
        </div>
      ))}
    </section>
  );
}

/**
 * "Read reviews" next to the stars at the top of a product page.
 *
 * Opens the reviews tab and scrolls to it. A plain `#reviews` anchor would
 * scroll to a panel that might be hidden, which looks like a broken link.
 */
export function SelectTabLink({
  tab,
  targetId,
  className,
  children,
}: {
  tab: string;
  targetId: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        window.dispatchEvent(new CustomEvent(SELECT_TAB_EVENT, { detail: tab }));
        // After the panel is shown, not before, or there is nothing to reach.
        requestAnimationFrame(() => {
          document
            .getElementById(targetId)
            ?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }}
    >
      {children}
    </button>
  );
}
