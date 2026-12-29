"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PORTAL_NAV, isPortalLinkActive, portalLinkClass } from "./nav-shared";

/**
 * usePathname() is URL data: with Cache Components, reading it outside a
 * <Suspense> boundary is a build error because the value is only known at
 * request time. The layout keeps this behind a boundary whose fallback is the
 * same tabs without the highlight.
 */
export function PortalNav() {
  const pathname = usePathname();

  return (
    <>
      {PORTAL_NAV.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={
            isPortalLinkActive(item.href, pathname) ? "page" : undefined
          }
          className={portalLinkClass(isPortalLinkActive(item.href, pathname))}
        >
          {item.label}
        </Link>
      ))}
    </>
  );
}
