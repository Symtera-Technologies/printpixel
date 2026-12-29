"use client";

import { useRef, useState, type ReactNode } from "react";

/**
 * The menu button and the full-screen menu it opens, below the width where
 * the header has room for the category links.
 *
 * A native <dialog>, which brings the focus trap, Esc and the inert page
 * behind it for free. The links inside are rendered on the server and passed
 * in; this component only opens and closes.
 */
export function MobileMenu({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        className="icon-btn menu-btn"
        type="button"
        aria-expanded={open}
        aria-controls="menu"
        aria-label="Menu"
        /*
         * The browser's own way of wiring a button to a dialog, so the menu
         * still opens when this script has not loaded or never will. React's
         * types do not know the two attributes yet, hence the spread.
         */
        {...{ commandfor: "menu", command: "show-modal" }}
        onClick={() => {
          // Runs before the command above, which then finds the dialog open
          // and does nothing. The guard covers the reverse order.
          if (!dialog.current?.open) dialog.current?.showModal();
          setOpen(true);
        }}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M3 8h18M3 16h18" />
        </svg>
      </button>

      <dialog
        ref={dialog}
        className="menu"
        id="menu"
        aria-label="Menu"
        onClose={() => setOpen(false)}
        // A link inside navigates without reloading the page, so nothing
        // else would take the menu off the screen once it has been followed.
        onClick={(event) => {
          if ((event.target as Element).closest("a, [data-close]")) {
            dialog.current?.close();
          }
        }}
        onSubmit={() => dialog.current?.close()}
      >
        {children}
      </dialog>
    </>
  );
}
