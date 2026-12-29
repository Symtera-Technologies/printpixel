import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "./prisma";
import { decryptSecret, encryptSecret } from "./secrets";
import { base32Encode, generateSecret, otpauthUri, verifyTotp } from "./totp";

/**
 * Two-step sign-in for admin accounts.
 *
 * Off for everybody, including the owner, until an admin turns it on for their
 * own account from /admin/account. Nothing switches it on for them -- not the
 * seed, not a deploy, not another owner -- because the second factor lives on
 * their phone and only they can prove it is there.
 *
 * The secret is encrypted with the same key as the SMTP password
 * (lib/secrets.ts), which means rotating SESSION_SECRET makes it unreadable.
 * That is why the recovery codes are hashed instead: they go on surviving a
 * rotation, so the way out of a broken secret is the same as the way out of a
 * lost phone.
 *
 * Nothing here is cached. Who may sign in is a security fact.
 */

const RECOVERY_COUNT = 8;

/** 10 bytes -> 16 base32 characters, 80 bits. Typed once, if ever. */
const RECOVERY_BYTES = 10;

export type TwoFactorStatus = {
  enabled: boolean;
  enabledAt: string | null;
  /** The key waiting for its first code; null once enrolment is finished. */
  pendingSecret: string | null;
  /** Unused recovery codes. Zero, with 2FA on, is a lost phone away from a
   *  locked door -- the screen says so. */
  recoveryLeft: number;
  /** The stored secret will not decrypt, so SESSION_SECRET was rotated. */
  broken: boolean;
};

const SELECT = {
  email: true,
  totpSecret: true,
  totpEnabledAt: true,
  totpLastStep: true,
  totpRecoveryCodes: true,
} as const;

function readRow(adminId: string) {
  return prisma.adminUser.findUnique({
    where: { id: adminId },
    select: SELECT,
  });
}

function recoveryHashes(stored: string | null | undefined): string[] {
  if (!stored) return [];
  try {
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    // A hand-edited row reads as "no codes left" rather than throwing on the
    // login path. The screen shows the count, so it is visible.
    return [];
  }
}

/** Dashes and case are for the eye; the hash is of the characters alone. */
function hashRecovery(code: string): string {
  const normalised = code.replace(/[^0-9a-z]/gi, "").toUpperCase();
  return createHash("sha256").update(normalised).digest("hex");
}

function newRecoveryCode(): string {
  const raw = base32Encode(randomBytes(RECOVERY_BYTES));
  // Grouped in fours, which is how a code gets typed accurately off paper.
  return (raw.match(/.{1,4}/g) ?? [raw]).join("-");
}

export async function readTwoFactor(adminId: string): Promise<TwoFactorStatus> {
  const admin = await readRow(adminId);
  const stored = admin?.totpSecret ?? "";
  const secret = stored ? decryptSecret(stored) : null;
  const enabled = Boolean(admin?.totpEnabledAt);

  return {
    enabled,
    enabledAt: admin?.totpEnabledAt ? admin.totpEnabledAt.toISOString() : null,
    pendingSecret: !enabled && secret ? secret : null,
    recoveryLeft: recoveryHashes(admin?.totpRecoveryCodes).length,
    broken: stored !== "" && secret === null,
  };
}

/**
 * Starts enrolment, or hands back the key that is already waiting for its
 * first code.
 *
 * Re-issuing on every visit would quietly invalidate the key the admin has
 * just finished typing into their phone.
 */
export async function beginEnrolment(adminId: string): Promise<string | null> {
  const current = await readTwoFactor(adminId);
  if (current.enabled) return null;
  if (current.pendingSecret) return current.pendingSecret;

  const secret = generateSecret();
  await prisma.adminUser.update({
    where: { id: adminId },
    data: {
      totpSecret: encryptSecret(secret),
      totpLastStep: null,
      totpRecoveryCodes: null,
    },
  });

  return secret;
}

export type EnrolmentResult =
  { ok: true; recoveryCodes: string[] } | { ok: false; message: string };

/**
 * Turns it on, once a code off the phone proves the key arrived there.
 *
 * The recovery codes are generated here and returned in the clear exactly
 * once: only their hashes are stored, so this return value is the only time
 * anybody will ever see them.
 */
export async function confirmEnrolment(
  adminId: string,
  code: string,
): Promise<EnrolmentResult> {
  const admin = await readRow(adminId);
  if (!admin) return { ok: false, message: "That account no longer exists." };
  if (admin.totpEnabledAt) {
    return { ok: false, message: "Two-step sign-in is already on." };
  }

  const secret = admin.totpSecret ? decryptSecret(admin.totpSecret) : null;
  if (!secret) {
    return { ok: false, message: "There is no key waiting. Start again." };
  }

  const step = verifyTotp(secret, code);
  if (step === null) {
    return {
      ok: false,
      message:
        "That code is not right. Check the time on your phone, then try the next one.",
    };
  }

  const codes = Array.from({ length: RECOVERY_COUNT }, newRecoveryCode);
  await prisma.adminUser.update({
    where: { id: adminId },
    data: {
      totpEnabledAt: new Date(),
      totpLastStep: step,
      totpRecoveryCodes: JSON.stringify(codes.map(hashRecovery)),
    },
  });

  return { ok: true, recoveryCodes: codes };
}

/** "unreadable" is the rotated-secret case: the app's codes cannot be checked
 *  at all, and only a recovery code will get this admin in. */
export type SecondFactor = "ok" | "wrong" | "unreadable";

/**
 * Spends a second factor: six digits from the app, or one of the recovery
 * codes, which is used up in the act of using it.
 *
 * Called at sign-in, with the password already verified, and when an admin
 * turns their own two-step sign-in back off.
 */
export async function spendSecondFactor(
  adminId: string,
  code: string,
): Promise<SecondFactor> {
  const admin = await readRow(adminId);
  if (!admin) return "wrong";

  const digits = code.replace(/\D/g, "");
  if (digits.length === 6) {
    const secret = admin.totpSecret ? decryptSecret(admin.totpSecret) : null;
    if (!secret) return "unreadable";

    const step = verifyTotp(secret, digits, {
      afterStep: admin.totpLastStep ?? -1,
    });
    if (step === null) return "wrong";

    await prisma.adminUser.update({
      where: { id: adminId },
      data: { totpLastStep: step },
    });
    return "ok";
  }

  const hashes = recoveryHashes(admin.totpRecoveryCodes);
  const used = hashes.indexOf(hashRecovery(code));
  if (used === -1) return "wrong";

  // shortcut: read, filter, write. Two sign-ins racing the same recovery code
  // in the same instant would both be accepted. One code per row, deleted
  // where it matches, if admins ever sign in from two places at once.
  await prisma.adminUser.update({
    where: { id: adminId },
    data: {
      totpRecoveryCodes: JSON.stringify(
        hashes.filter((_, index) => index !== used),
      ),
    },
  });
  return "ok";
}

/**
 * Turns it off for whoever owns the account.
 *
 * Deliberately not used by an admin on their own account: /admin/account
 * spends a code first, so a borrowed session cannot quietly remove the thing
 * that is protecting it. An owner may clear it for somebody else, which is
 * what happens when a colleague loses their phone with no codes left.
 */
export async function clearTwoFactor(adminId: string): Promise<void> {
  await prisma.adminUser.update({
    where: { id: adminId },
    data: {
      totpSecret: null,
      totpEnabledAt: null,
      totpLastStep: null,
      totpRecoveryCodes: null,
    },
  });
}

/** The URI an authenticator app reads, labelled with the shop and the admin. */
export function enrolmentUri(options: {
  secret: string;
  email: string;
  shopName: string;
}): string {
  return otpauthUri({
    secret: options.secret,
    account: options.email,
    issuer: options.shopName || "Store admin",
  });
}
