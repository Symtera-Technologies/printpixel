import Link from "next/link";
import { connection } from "next/server";
import { getCurrentMember } from "@/lib/members";

/**
 * The header's account link.
 *
 * It reads a cookie, so it has to sit inside a <Suspense> boundary in the
 * layout -- without one, every storefront route stops being prerenderable.
 * `AccountLinkFallback` is what the static shell carries in the meantime:
 * the sign-in link, which is also the right answer for most visitors, so the
 * swap is usually invisible.
 *
 * An icon, deliberately quiet. The shop sells to guests and will keep selling
 * to guests; a prominent "Sign in" at the top of a storefront that does not
 * need an account is an invitation to abandon a basket.
 */
function PersonLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="icon-btn" aria-label={label} title={label}>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        aria-hidden="true"
      >
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" />
      </svg>
    </Link>
  );
}

export function AccountLinkFallback() {
  return <PersonLink href="/account/login" label="Sign in" />;
}

export async function AccountLink() {
  // Verifying the session reads the clock, which Next only allows once the
  // render has said it is request-time work; reading a cookie is not enough.
  await connection();
  const member = await getCurrentMember();

  return member ? (
    <PersonLink href="/account" label="Your account" />
  ) : (
    <AccountLinkFallback />
  );
}
