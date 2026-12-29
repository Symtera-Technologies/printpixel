import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getCurrentMember } from "@/lib/members";
import { signOutMemberAction } from "../actions";
import { PortalNav } from "./portal-nav";
import { PORTAL_NAV, portalLinkClass } from "./nav-shared";

export const metadata: Metadata = {
  title: { default: "Your account", template: "%s - Your account" },
  // The whole portal holds addresses and order history.
  robots: { index: false, follow: false },
};

// The one registration heading on each portal screen.
const greetingClass = "reg text-5xl sm:text-6xl";

/**
 * The portal shell.
 *
 * Not async, and it never awaits the session at the top level: with Cache
 * Components an awaited session here would hold {children} behind the request
 * and cost the segment its static shell. The greeting and the nav's active
 * state each get their own boundary -- the same arrangement as the admin
 * shell, for the same reason.
 *
 * The pages themselves call requireMember(). This layout only decorates; a
 * layout is not an authorisation boundary, because a page can be rendered
 * without one on a client navigation.
 */
export default function MemberPortalLayout({
  children,
}: LayoutProps<"/account">) {
  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <Suspense fallback={<h1 className={greetingClass}>Hello</h1>}>
          <Greeting />
        </Suspense>

        <Suspense fallback={null}>
          <SignOut />
        </Suspense>
      </header>

      <nav
        aria-label="Account"
        className="scroll-none flex overflow-x-auto border-b border-border-subtle"
      >
        <Suspense
          fallback={PORTAL_NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={portalLinkClass(false)}
            >
              {item.label}
            </Link>
          ))}
        >
          <PortalNav />
        </Suspense>
      </nav>

      {children}
    </div>
  );
}

async function Greeting() {
  const member = await getCurrentMember();
  return (
    <h1 className={greetingClass}>
      {member ? `Hello, ${member.name.split(" ")[0]}` : "Hello"}
    </h1>
  );
}

async function SignOut() {
  const member = await getCurrentMember();
  if (!member) return null;

  return (
    <form
      action={signOutMemberAction}
      className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2"
    >
      <span className="min-w-0 truncate text-sm text-ink-soft">
        Signed in as {member.email}
      </span>
      <button type="submit" className="btn btn--ghost btn--sm">
        Sign out
      </button>
    </form>
  );
}
