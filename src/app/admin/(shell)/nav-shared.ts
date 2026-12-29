export type AdminNavItem = { href: string; label: string };

/**
 * A heading of `null` means the items sit above the first heading.
 *
 * `ink` is the plate the group is printed in: the four parts of the menu are
 * cyan, magenta, yellow and K, and the screens above them, which read across
 * all four, carry every ink. admin.css draws it, and hands the current
 * screen's to the page.
 */
export type AdminNavGroup = {
  label: string | null;
  ink: "all" | "c" | "m" | "y" | "k";
  items: AdminNavItem[];
};

/**
 * The admin menu, in groups.
 *
 * It used to be flat and in the order the features were built: Home page
 * between Brands and Reviews, Import between Pages and Appearance, and Orders
 * seventh of thirteen. That made the screen this admin is opened for most
 * often one of the hardest to pick out of the list.
 *
 * The grouping is by where the work comes from, which is the distinction a
 * shop owner already has in their head:
 *
 *   Orders      what customers sent you, and needs answering
 *   Catalogue   what you sell, and where it comes from
 *   Storefront   what a visitor sees
 *   Settings    the setup, which is touched once and then left
 *
 * In that order, because it is the order of a working day: the orders that
 * came in overnight, then the stock behind them, then the shop window, then
 * the things that only change when something else has gone wrong.
 */
export const ADMIN_NAV_GROUPS: AdminNavGroup[] = [
  {
    label: null,
    ink: "all",
    items: [
      { href: "/admin", label: "Dashboard" },
      // Above the first heading because it reads across all of them.
      { href: "/admin/reports", label: "Reports" },
    ],
  },
  {
    label: "Orders",
    ink: "c",
    // Everything here arrives from a customer and waits for the shop to act:
    // an order to pack, a quote to answer, an account to look up, a review
    // to approve.
    items: [
      { href: "/admin/orders", label: "Orders" },
      { href: "/admin/quotes", label: "Quotes" },
      { href: "/admin/customers", label: "Customers" },
      { href: "/admin/reviews", label: "Reviews" },
    ],
  },
  {
    label: "Catalogue",
    ink: "m",
    // Import sits here rather than beside Settings: what it does is add
    // products, so it belongs with the products it adds.
    items: [
      { href: "/admin/products", label: "Products" },
      { href: "/admin/categories", label: "Categories" },
      { href: "/admin/brands", label: "Brands" },
      { href: "/admin/import", label: "Import" },
    ],
  },
  {
    label: "Storefront",
    ink: "y",
    // The screens that change what a visitor sees without changing what is
    // for sale. The home-page composer at /admin/home is not listed: the home
    // page is coded now, so nothing it edits is shown. Its route and code are
    // still there for whoever wires a section back in.
    items: [
      { href: "/admin/pages", label: "Pages" },
      { href: "/admin/appearance", label: "Appearance" },
    ],
  },
  {
    label: "Settings",
    ink: "k",
    items: [
      { href: "/admin/settings", label: "Settings" },
      { href: "/admin/users", label: "Admins" },
      // Beside Admins because it is the same question from the other side:
      // who can change things, and what they changed.
      { href: "/admin/activity", label: "Activity" },
      // The only item here a staff account can actually use: it is about the
      // person signed in, not about the shop.
      { href: "/admin/account", label: "Your sign-in" },
    ],
  },
];

export function isNavItemActive(href: string, pathname: string): boolean {
  // "/admin" must not light up on every admin page.
  return href === "/admin" ? pathname === "/admin" : pathname.startsWith(href);
}
