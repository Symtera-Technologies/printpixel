import "server-only";
import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { SIGNING_ALGORITHM, signingKey } from "./signing";

/**
 * Admin sessions are a signed JWT in an httpOnly cookie. There is no session
 * table: the token carries the admin id, and the data-access layer in auth.ts
 * re-reads the admin from the database on every request, so a deleted or
 * demoted admin loses access immediately rather than at token expiry.
 */

const COOKIE_NAME = "admin_session";
const ALGORITHM = SIGNING_ALGORITHM;
const MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

export type SessionPayload = {
  adminId: string;
  email: string;
  /**
   * The admin's `sessionEpoch` when this token was signed. auth.ts compares it
   * with the row's current value, so bumping the column revokes every token
   * issued before it -- exactly, with no clock involved.
   */
  epoch: number;
};

/** Signs a session token and sets it as an httpOnly cookie. */
export async function createSession(payload: SessionPayload): Promise<void> {
  const token = await new SignJWT({
    email: payload.email,
    epoch: payload.epoch,
  })
    .setProtectedHeader({ alg: ALGORITHM })
    .setSubject(payload.adminId)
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

/** Returns the verified session, or null if absent, tampered with or expired. */
export async function readSession(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, signingKey(), {
      algorithms: [ALGORITHM],
    });
    if (!payload.sub) return null;
    return {
      adminId: payload.sub,
      email: typeof payload.email === "string" ? payload.email : "",
      // An older token, signed before the claim existed, reads as epoch 0 --
      // which is what a never-revoked admin's column says, so it still works.
      epoch: typeof payload.epoch === "number" ? payload.epoch : 0,
    };
  } catch {
    // Invalid signature, expired, or malformed. Treat all as "not signed in".
    return null;
  }
}

export async function destroySession(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(COOKIE_NAME);
}

export const SESSION_COOKIE_NAME = COOKIE_NAME;

/**
 * Marks a bounce to the login page as "your token was refused", as opposed to
 * "you are not signed in".
 *
 * Shared by requireAdmin(), the CSV route and proxy.ts, which between them
 * form the handshake that stops the two from redirecting at each other: the
 * page says why it bounced, and the Proxy -- the only one of the three that
 * may write a cookie -- clears the dead one.
 */
export const EXPIRED_PARAM = "expired";

/** Where to send somebody whose session token was refused. */
export const LOGIN_EXPIRED_PATH = `/admin/login?${EXPIRED_PARAM}=1`;
