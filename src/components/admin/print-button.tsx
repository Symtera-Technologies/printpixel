"use client";

/**
 * Opens the browser's print dialog.
 *
 * It is pure convenience -- Ctrl+P does the same thing -- so with scripting
 * off it hides itself rather than sitting there as a button that does nothing.
 * `.no-js` is on <html> until the inline script in the root layout removes it.
 */
export function PrintButton({ className }: { className: string }) {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className={`${className} [.no-js_&]:hidden`}
    >
      Print
    </button>
  );
}
