import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { EXPIRED_PARAM, SESSION_COOKIE_NAME } from "@/lib/session";
import { MEMBER_SESSION_COOKIE_NAME } from "@/lib/member-session";

/**
 * Next.js 16 renamed Middleware to Proxy. Per the docs, Proxy must NOT be the
 * authorisation boundary -- it only does an optimistic cookie-presence check so
 * signed-out visitors get bounced instantly instead of streaming a page that
 * then redirects. No token is verified here and no database is touched.
 *
 * Real authorisation is requireAdmin() in src/lib/auth.ts and requireMember()
 * in src/lib/members.ts, which every guarded page and Server Action calls for
 * itself.
 *
 * It is not only about speed. A prerendered layout shell is flushed before the
 * page component runs, so a redirect thrown inside the page cannot set the
 * status of a response that has already started -- the long version is in the
 * note on app/(store)/category/[slug]/page.tsx. A visitor with scripting off
 * would be left looking at a shell. Redirecting here happens before the
 * response exists, which is why both halves of the site do it this way.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  return pathname.startsWith("/account")
    ? member(request, pathname)
    : admin(request, pathname);
}

/**
 * `cookies.has()` is not the question being asked here.
 *
 * Signing out sends `name=; Max-Age=0`, and a browser drops the cookie on
 * receiving it -- but a request that carries the empty cookie anyway still
 * satisfies has(), and the optimistic check would wave it through to a page
 * whose shell has already flushed by the time requireMember() refuses it. An
 * empty cookie is no cookie.
 */
function hasToken(request: NextRequest, name: string): boolean {
  return Boolean(request.cookies.get(name)?.value);
}

function admin(request: NextRequest, pathname: string) {
  const hasSessionCookie = hasToken(request, SESSION_COOKIE_NAME);

  if (pathname === "/admin/login") {
    /**
     * A page that bounced the visitor here because the token was no good says
     * so in the URL, and that handshake is what stops a loop.
     *
     * Without it the two halves chase each other forever: a stale cookie is
     * still a cookie, so this rule sends the browser to /admin, requireAdmin()
     * rejects the token and sends it back here, and the browser spins.
     *
     * But a hint is all the marker can ever be. It rides on the URL, so anyone
     * can send it -- including an attacker whose link a signed-in admin
     * clicks. It is enough to suppress the redirect, which is the whole job it
     * was added for, and it is not evidence about anybody's token, so nothing
     * is written on the strength of it. This rule used to clear the session
     * cookie here, which made a plain cross-site GET a forced logout.
     *
     * Which leaves nothing to write at all. A stale cookie simply stays put:
     * it gets past the presence check, requireAdmin() refuses it, the visitor
     * lands on this form, and signing in overwrites it -- exactly how the
     * member half below has always worked. The loop still cannot form, because
     * /admin bounces here with the marker and the marker stops this rule
     * bouncing back.
     */
    const bounced = request.nextUrl.searchParams.has(EXPIRED_PARAM);

    if (hasSessionCookie && !bounced) {
      return NextResponse.redirect(new URL("/admin", request.url));
    }

    return NextResponse.next();
  }

  if (!hasSessionCookie) {
    return NextResponse.redirect(new URL("/admin/login", request.url));
  }

  return NextResponse.next();
}

/** The two pages inside /account that exist in order to be reached signed out. */
const MEMBER_OPEN_PATHS = new Set(["/account/login", "/account/register"]);

/**
 * The member portal's half, which is deliberately simpler than the admin's.
 *
 * There is no redirect-if-signed-in rule on /account/login, so there is no
 * loop to break and no `?expired=` handshake to break it with: a stale cookie
 * gets past this check, requireMember() refuses it, and the visitor lands on
 * the sign-in form -- which is where they needed to be anyway. Signing in
 * overwrites the dead cookie.
 *
 * Signing in again when already signed in is harmless, which is the other
 * reason not to add that rule. The admin's loop is a standing reminder of
 * what the convenience costs.
 */
function member(request: NextRequest, pathname: string) {
  if (MEMBER_OPEN_PATHS.has(pathname)) return NextResponse.next();

  if (!hasToken(request, MEMBER_SESSION_COOKIE_NAME)) {
    return NextResponse.redirect(new URL("/account/login", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/admin/:path*", "/account/:path*"],
};
