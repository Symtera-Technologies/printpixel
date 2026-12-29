export const PORTAL_NAV = [
  { href: "/account", label: "Overview" },
  { href: "/account/orders", label: "Orders" },
  { href: "/account/payments", label: "Payments" },
  { href: "/account/profile", label: "Your details" },
];

/**
 * Shared by the static fallback (server) and the highlighted list (client),
 * so the tabs do not visibly shift when the active state streams in. Same
 * trick as the admin nav.
 *
 * Both states carry the 3px rule and differ only in its colour, which is the
 * part of that trick that matters: a border that appears would move the text.
 */
export function portalLinkClass(isActive: boolean): string {
  const base =
    "inline-flex min-h-11 shrink-0 items-center border-b-[3px] px-2.5 text-[0.9375rem] -outline-offset-3 sm:px-4 sm:text-base focus-visible:outline-3 focus-visible:outline-[#ffed00]";
  return isActive
    ? `${base} border-accent text-ink`
    : `${base} border-transparent text-ink-soft transition-colors hover:text-ink`;
}

export function isPortalLinkActive(href: string, pathname: string): boolean {
  // "/account" must not light up on every tab.
  return href === "/account" ? pathname === "/account" : pathname.startsWith(href);
}
