import "server-only";

/**
 * The one place SESSION_SECRET is read.
 *
 * Two things are signed with it: the admin session (lib/session.ts) and the
 * order receipt cookie (lib/orders.ts). They share this reader so the length
 * check cannot drift between them, and so a weak secret fails loudly in both
 * rather than in whichever one happens to be audited.
 */
export function signingKey(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "SESSION_SECRET is missing or too short. Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"",
    );
  }
  return new TextEncoder().encode(secret);
}

export const SIGNING_ALGORITHM = "HS256";
