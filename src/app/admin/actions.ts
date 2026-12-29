"use server";

import { z } from "zod";
import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { spendSecondFactor } from "@/lib/admin-totp";
import { createSession, destroySession } from "@/lib/session";
import { clientKey, rateLimit, resetRateLimit } from "@/lib/rate-limit";

const LoginSchema = z.object({
  email: z.email().max(200),
  // A maximum here is tidiness rather than a bound: the framework already caps
  // the action body at 1 MB and bcrypt reads only the first 72 UTF-8 bytes.
  // It is here so the login form agrees with the 200 that /admin/users applies
  // to the password an owner types for a colleague.
  password: z.string().min(1).max(200),
});

/**
 * `needsCode` is what turns the one form into two steps: the password was
 * right and this account has two-step sign-in on, so the form grows a code
 * field and the password it is still holding gets posted again with it. No
 * half-signed-in cookie, no challenge token, no second table -- the only
 * thing that is ever set is a session, and only once both halves are in.
 */
export type LoginState = { error?: string; needsCode?: boolean };

/**
 * Deliberately vague on failure: telling the caller whether the email exists
 * turns the login form into an account enumerator. We also run bcrypt.compare
 * against a dummy hash when the email is unknown, so a missing account and a
 * wrong password take roughly the same time to answer.
 */
const DUMMY_HASH =
  "$2b$12$C6UzMDM.H6dfI/f/IKcEe.e2VkaRqkFr5qWuMmFC/dWOqYdWhXO1u";

/**
 * The bound on guessing the one password that owns everything.
 *
 * /admin/login is reachable with no cookie by design and sits behind no network
 * gate, and this function holds the only comparison against an AdminUser hash
 * in the repository -- so it is the last trusted decision point for the admin
 * password and nothing upstream can enforce this for it.
 *
 * Three layers, and the order they are taken in is the whole fix.
 */

/** Per attributed source: the conventional first layer, and best effort only.
 *  clientKey() returns null unless TRUSTED_PROXY_HOPS says a proxy attributed
 *  the request, so on a direct deployment this layer is simply absent rather
 *  than counted against a header the caller wrote. */
const BY_SOURCE_LIMIT = 8;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;

/** Per address, counted once per comparison that actually ran. It SLOWS a
 *  wrong password and never refuses a right one. A per-address *refusal* would
 *  be an unauthenticated lockout aimed at a named admin, renewable every
 *  window -- and because such a refusal has to be worded like a wrong
 *  password, the owner could not tell why they were locked out. Clearing the
 *  window on success cannot cure that either: a refusal taken before the
 *  comparison means a correct password never reaches the line that clears it. */
const BY_ADDRESS_LIMIT = 25;
const SLOW_WRONG_PASSWORD_MS = 2000;

/** Guesses at the second factor, per account, and a refusal rather than a
 *  slowdown. Six digits is a million, but three of them are live at any
 *  moment and the by-address window above only slows a wrong answer down --
 *  at one guess every two seconds a day of grinding is a real chance. Five
 *  per window makes it nothing, and five is more than a correct code ever
 *  needs. Unlike a per-identity password lockout this cannot be aimed at an
 *  admin from outside, because reaching it costs their password first. */
const BY_CODE_LIMIT = 5;

/** The one hard bound on pre-authentication CPU, and the only one here that
 *  does not rest on an attacker-chosen string. bcryptjs is plain JavaScript,
 *  so a cost-12 comparison runs on this thread -- the same thread that renders
 *  the storefront -- not in a native pool. */
const MAX_PREAUTH_HASHES = 4;
let preauthHashesInFlight = 0;

/** One wording for every refusal that depends on the submitted identity. */
const REFUSED = "Those details do not match an account.";

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The expensive step, done with a slot held.
 *
 * The claim sits next to the test with no await between them, and the release
 * is in a finally in the same function. A test and a claim separated by an
 * await -- the database read, say -- would bound nothing: every request that
 * arrived in the same event-loop turn would pass the test before any of them
 * had incremented.
 *
 * Returns null when the process is already doing as much unauthenticated
 * hashing as it is willing to do.
 */
async function checkPasswordUnderCeiling(email: string, password: string) {
  if (preauthHashesInFlight >= MAX_PREAUTH_HASHES) return null;
  preauthHashesInFlight += 1;
  try {
    const row = await prisma.adminUser.findUnique({ where: { email } });

    // Still against DUMMY_HASH when the row is missing: skipping the
    // comparison would hand back the timing oracle this was written to close.
    const matches = await bcrypt.compare(
      password,
      row?.passwordHash ?? DUMMY_HASH,
    );
    return { row, matches };
  } finally {
    preauthHashesInFlight -= 1;
  }
}

export async function loginAction(
  _previous: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const parsed = LoginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { error: "Enter a valid email address and your password." };
  }

  const email = parsed.data.email.toLowerCase();
  const addressKey = `admin-login-email:${email}`;

  // Worded exactly like a wrong password: a limiter that announces itself per
  // identity is the enumerator the vague message exists to prevent.
  const source = await clientKey("admin-login");
  if (source !== null) {
    const bySource = rateLimit(source, BY_SOURCE_LIMIT, LOGIN_WINDOW_MS);
    if (!bySource.allowed) return { error: REFUSED };
  }

  // This refusal may say what it is, because it does not depend on the
  // submitted identity and so discloses nothing about it. It is a deliberate
  // trade: under a flood the admin login answers "too busy" rather than
  // letting an unauthenticated caller set the rate of cost-12 hashing for the
  // process that also renders the storefront.
  const attempt = await checkPasswordUnderCeiling(email, parsed.data.password);
  if (!attempt) {
    return { error: "Too busy to check that right now. Try again shortly." };
  }

  const { row: admin, matches: passwordMatches } = attempt;

  // Counted after the work, so a request the ceiling turned away does not
  // spend this address's budget.
  const guesses = rateLimit(addressKey, BY_ADDRESS_LIMIT, LOGIN_WINDOW_MS);

  if (!admin || !passwordMatches) {
    // Then slow it down. The wait is taken after the hash slot was released,
    // so a run of wrong guesses holds a connection rather than a hash slot and
    // cannot keep the pre-auth ceiling closed against the real admin.
    if (!guesses.allowed) await wait(SLOW_WRONG_PASSWORD_MS);
    return { error: REFUSED };
  }

  // Said plainly, because it only appears once the password was right -- so it
  // tells an attacker nothing they did not already have, and it saves a
  // deactivated colleague from retyping a password that is not the problem.
  if (!admin.isActive) {
    return { error: "That account has been deactivated. Ask an owner." };
  }

  // The real admin got in, so a run of guesses aimed at their address must not
  // leave them slowed down. This line is reachable precisely because the
  // per-address window never refuses a correct password.
  resetRateLimit(addressKey);

  // The second factor, for the admins who have turned it on. Everything above
  // ran first on purpose: the code is only ever asked for, or counted, once
  // the password it protects has been proved right, so the form never tells a
  // stranger which accounts have two-step sign-in.
  if (admin.totpEnabledAt) {
    const code = String(formData.get("code") ?? "").trim();
    if (code === "") {
      return {
        error: "Enter the six-digit code from your authenticator app.",
        needsCode: true,
      };
    }

    const codeKey = `admin-login-code:${admin.id}`;
    if (!rateLimit(codeKey, BY_CODE_LIMIT, LOGIN_WINDOW_MS).allowed) {
      return {
        error: "Too many codes tried. Wait ten minutes and start again.",
        needsCode: true,
      };
    }

    const factor = await spendSecondFactor(admin.id, code);
    if (factor === "unreadable") {
      return {
        error:
          "This account's authenticator key cannot be read, so its codes no longer work. Use a recovery code, or ask an owner to turn two-step sign-in off.",
        needsCode: true,
      };
    }
    if (factor !== "ok") {
      return {
        error: "That code is not right, or has been used already.",
        needsCode: true,
      };
    }

    resetRateLimit(codeKey);
  }

  await prisma.adminUser.update({
    where: { id: admin.id },
    data: { lastLoginAt: new Date() },
  });

  await createSession({
    adminId: admin.id,
    email: admin.email,
    epoch: admin.sessionEpoch,
  });

  // redirect() throws to unwind rendering, so it must sit outside any try/catch.
  redirect("/admin");
}

export async function logoutAction(): Promise<void> {
  await destroySession();
  redirect("/admin/login");
}
