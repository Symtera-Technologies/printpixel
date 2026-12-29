import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { prisma } from "./prisma";
import { LOGIN_EXPIRED_PATH, readSession } from "./session";

/**
 * The data-access layer for admin identity.
 *
 * proxy.ts does an optimistic cookie-presence redirect for UX, but it is NOT
 * the authorization boundary -- the Next.js docs are explicit that Proxy must
 * not be used for session management. Every admin page and every Server Action
 * calls requireAdmin() itself, because Server Actions are reachable by direct
 * POST regardless of what the UI renders.
 *
 * Only the database lookup is memoised with React.cache, keyed by admin id.
 * The cookie read is deliberately NOT memoised: a Server Action request runs
 * the action and then re-renders the route in the same request, and a memo
 * spanning both phases makes `cookies()` re-enter with the other phase's cookie
 * store, which trips a Next.js invariant ("Received an underlying cookies
 * object that does not match either `cookies` or `mutableCookies`"). Reading
 * the cookie is cheap; the query is what was worth sharing.
 *
 * Also deliberately not 'use cache: private': caching identity would let a
 * revoked admin keep working until the entry went stale.
 *
 * These functions read cookies, so callers must sit inside a <Suspense>
 * boundary -- with Cache Components a cookie read outside one is a build error.
 */

export type CurrentAdmin = {
  id: string;
  name: string;
  email: string;
  role: "OWNER" | "STAFF";
};

const loadAdminById = cache(
  async (
    adminId: string,
  ): Promise<
    (CurrentAdmin & { isActive: boolean; sessionEpoch: number }) | null
  > => {
    const admin = await prisma.adminUser.findUnique({
      where: { id: adminId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        sessionEpoch: true,
      },
    });
    return admin ?? null;
  },
);

/**
 * The signed-in admin, or null. Three ways a valid token stops working, all
 * checked here rather than at token expiry, because "revoked" has to mean now:
 *
 * - the row is gone;
 * - the row is deactivated;
 * - the token's epoch is behind the row's, which is how an owner signs
 *   somebody out of every browser they are holding.
 *
 * The epoch is a counter rather than a timestamp on purpose. An earlier
 * version compared the token's `iat` against `passwordChangedAt`, which has
 * two problems: `iat` has one-second resolution, so a token issued in the same
 * second as a reset survived it (the harness hit that window on the first
 * run), and any clock comparison invites a timezone bug. A counter is exact.
 */
export async function getCurrentAdmin(): Promise<CurrentAdmin | null> {
  const session = await readSession();
  if (!session) return null;

  const admin = await loadAdminById(session.adminId);
  if (!admin || !admin.isActive) return null;

  if (admin.sessionEpoch !== session.epoch) return null;

  return {
    id: admin.id,
    name: admin.name,
    email: admin.email,
    role: admin.role,
  };
}

/**
 * Returns the signed-in admin, or sends the visitor to the login page.
 *
 * The redirect carries `?expired=1` whenever a cookie was presented, which
 * tells proxy.ts to clear the dead token instead of bouncing the browser
 * straight back here. See LOGIN_EXPIRED_PATH.
 */
export async function requireAdmin(): Promise<CurrentAdmin> {
  const admin = await getCurrentAdmin();
  if (!admin) redirect(LOGIN_EXPIRED_PATH);
  return admin;
}

/**
 * Narrower guard, for the things that cannot be undone from inside the admin:
 * the settings table, deleting a product, a category or a page, and managing
 * admins themselves. Staff run the shop day to day; an owner changes what the
 * shop is.
 *
 * Actions throw rather than redirect. A Server Action is reachable by direct
 * POST, so a refusal has to be a refusal -- and the UI never offers these
 * buttons to staff, so reaching this line means the request did not come from
 * the UI. Screens ask `isOwner()` instead and render an explanation.
 */
export async function requireOwner(): Promise<CurrentAdmin> {
  const admin = await requireAdmin();
  if (admin.role !== "OWNER") {
    throw new Error("This action is for owners only.");
  }
  return admin;
}

/** For screens: lets a page explain itself instead of throwing a 500. */
export async function isOwner(): Promise<boolean> {
  const admin = await getCurrentAdmin();
  return admin?.role === "OWNER";
}
