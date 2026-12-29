import Link from "next/link";
import { Fragment } from "react";
import { ADMIN_NAV_GROUPS, isNavItemActive } from "./nav-shared";

/**
 * The admin menu, rendered once for both the server fallback and the client
 * list that highlights the current page.
 *
 * No "use client" here on purpose: with no hooks of its own it renders in
 * either environment, so the layout can show it while `usePathname()` is still
 * suspended and get back markup identical but for the highlight. The two used
 * to be separate copies of the same map, which is a shift in the nav waiting
 * to happen the next time only one of them is edited.
 *
 * `pathname` is null when nothing is known yet, which is simply "no item is
 * active" rather than a special case to render around. The highlight itself
 * is `aria-current`, which admin.css styles, so the two renders differ by
 * that one attribute and nothing shifts when the second arrives.
 *
 * The groups are Fragments so every link stays a direct child of the <nav>
 * flex container, and the headings are flex children too -- hidden below `md`,
 * where the nav is one scrolling row and a heading would read as a link. The
 * items keep their order either way, so the grouping still decides what sits
 * next to what on a phone.
 */
export function AdminNavList({ pathname }: { pathname: string | null }) {
  return (
    <>
      {ADMIN_NAV_GROUPS.map((group) => (
        <Fragment key={group.label ?? "top"}>
          {group.label ? (
            <p className="adm-group" data-ink={group.ink}>
              {group.label}
            </p>
          ) : null}
          {group.items.map((item) => {
            const active =
              pathname !== null && isNavItemActive(item.href, pathname);

            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className="adm-link"
                data-ink={group.ink}
              >
                {item.label}
              </Link>
            );
          })}
        </Fragment>
      ))}
    </>
  );
}
