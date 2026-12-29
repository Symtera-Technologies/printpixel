"use client";

import { useEffect, useRef } from "react";

/**
 * The header's search box, on every admin screen.
 *
 * A plain GET form to /admin/search, so it works with scripting off like
 * every other filter in here. The only thing the client adds is the shortcut:
 * "/" from anywhere that is not already a field puts the cursor in here,
 * which is the one habit this box is worth having.
 */
export function AdminSearchBox() {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      // Not while somebody is typing somewhere else: "/" belongs to the field
      // that has the cursor, and stealing it would make slashes unwritable in
      // a product description.
      const active = document.activeElement;
      if (
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLSelectElement ||
        (active instanceof HTMLElement && active.isContentEditable)
      ) {
        return;
      }

      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <form
      method="get"
      action="/admin/search"
      role="search"
      className="adm-search"
    >
      <label htmlFor="admin-search" className="sr-only">
        Search the admin
      </label>
      <input
        ref={input}
        id="admin-search"
        name="q"
        type="search"
        placeholder="Search orders, products, customers"
      />
      <kbd aria-hidden="true">/</kbd>
    </form>
  );
}
