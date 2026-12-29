"use client";

import { usePathname } from "next/navigation";
import { AdminNavList } from "./nav-list";

/**
 * usePathname() is URL data: with Cache Components, reading it outside a
 * <Suspense> boundary is a build error because the value is only known at
 * request time. The layout keeps this behind a boundary whose fallback is the
 * same list without the active highlight.
 */
export function NavItems() {
  return <AdminNavList pathname={usePathname()} />;
}
