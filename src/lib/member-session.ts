import "server-only";
import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { SIGNING_ALGORITHM, signingKey } from "./signing";

/**
 * Member sessions: the customer-facing twin of lib/session.ts.
 *
 * Same shape as the admin session and for the same reasons -- a signed JWT in
 * an httpOnly cookie, no session table, the row re-read on every request so
 * that "deactivated" means now rather than at token expiry.
 *
 * Two things keep the two apart:
 *
 * 1. A different cookie name, so signing in to the shop never disturbs an
 *    admin session in the same browser (and vice versa). Running the shop and
 *    buying from it in one browser is what an owner actually does.
 * 2. An audience claim. The two tokens are signed with the same key, so
 *    without it an admin token would verify here. It would still be refused
 *    -- its subject is an AdminUser id and nothing in Customer matches it --
 *    but relying on "no cuid collides across two tables" for a security
 *    boundary is a worse answer than saying which token is which.
 *
 * The reverse direction is already safe: a member token presented to the
 * admin verifier passes the signature check and then fails the lookup. The
 * audience is added only here because adding one to the admin session would
 * sign every admin out on deploy for no gain.
 *
 * Thirty days rather than the admin's seven. The threat is different -- this
 * token opens one person's own order history -- and a shop that signs people
 * out weekly teaches them to shop as guests instead.
 */

const COOKIE_NAME = "member_session";
const AUDIENCE = "member";
const MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

export type MemberSessionPayload = {
  customerId: string;
  email: string;
  /** The row's `sessionEpoch` when this token was signed. See lib/members.ts. */
  epoch: number;
};

export async function createMemberSession(
  payload: MemberSessionPayload,
): Promise<void> {
  const token = await new SignJWT({
    email: payload.email,
    epoch: payload.epoch,
  })
    .setProtectedHeader({ alg: SIGNING_ALGORITHM })
    .setSubject(payload.customerId)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE_SECONDS}s`)
    .sign(signingKey());

  const cookieStore = await cookies();
  cookieStore.set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: MAX_AGE_SECONDS,
  });
}

/** The verified member session, or null if absent, tampered with or expired. */
export async function readMemberSession(): Promise<MemberSessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, signingKey(), {
      algorithms: [SIGNING_ALGORITHM],
      audience: AUDIENCE,
    });
    if (!payload.sub) return null;
    return {
      customerId: payload.sub,
      email: typeof payload.email === "string" ? payload.email : "",
      epoch: typeof payload.epoch === "number" ? payload.epoch : 0,
    };
  } catch {
    // Wrong signature, wrong audience, expired or malformed: not signed in.
    return null;
  }
}

export async function destroyMemberSession(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(COOKIE_NAME);
}

export const MEMBER_SESSION_COOKIE_NAME = COOKIE_NAME;

/**
 * Where to send somebody who is not signed in.
 *
 * There is no `?expired=` handshake here, and no Proxy rule to need one: the
 * admin's loop came from Proxy redirecting on cookie *presence*, and nothing
 * guards /account but the pages themselves. A dead member cookie simply
 * renders the sign-in form, which is the right answer anyway.
 */
export const MEMBER_LOGIN_PATH = "/account/login";
