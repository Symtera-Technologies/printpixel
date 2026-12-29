import "server-only";
import bcrypt from "bcryptjs";
import { connection } from "next/server";
import { clearTwoFactor } from "./admin-totp";
import { prisma } from "./prisma";

/**
 * Admin accounts, and the rules that stop a shop locking itself out.
 *
 * Nothing here is cached: who may sign in is a security fact, and a stale
 * answer is the wrong kind of wrong. `await connection()` keeps the uncached
 * read out of prerendering (see lib/cart.ts for the same reason).
 *
 * There is no delete. An admin's name is quoted in the OrderEvent history --
 * "marked shipped by Asma" has to keep meaning something after she leaves --
 * so the row outlives the access, and `isActive` is what access rests on.
 */

export type AdminRole = "OWNER" | "STAFF";

export type AdminRow = {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  isActive: boolean;
  /** Whether they sign in with a code as well as a password. Their own
   *  decision; an owner can only take it away. */
  twoFactorOn: boolean;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
  createdAt: string;
};

export type AdminResult =
  | { ok: true; message: string }
  | { ok: false; message: string; errors?: Record<string, string> };

const BCRYPT_ROUNDS = 12;

const SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  isActive: true,
  totpEnabledAt: true,
  lastLoginAt: true,
  passwordChangedAt: true,
  createdAt: true,
} as const;

function toRow(row: {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  isActive: boolean;
  totpEnabledAt: Date | null;
  lastLoginAt: Date | null;
  passwordChangedAt: Date | null;
  createdAt: Date;
}): AdminRow {
  return {
    ...row,
    twoFactorOn: row.totpEnabledAt !== null,
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
    passwordChangedAt: row.passwordChangedAt
      ? row.passwordChangedAt.toISOString()
      : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listAdmins(): Promise<AdminRow[]> {
  await connection();

  const rows = await prisma.adminUser.findMany({
    orderBy: [{ isActive: "desc" }, { role: "asc" }, { name: "asc" }],
    select: SELECT,
  });

  return rows.map(toRow);
}

export async function getAdmin(id: string): Promise<AdminRow | null> {
  await connection();

  const row = await prisma.adminUser.findUnique({
    where: { id },
    select: SELECT,
  });
  return row ? toRow(row) : null;
}

/** How many owners could still sign in. The number that must never reach 0. */
async function activeOwnerCount(exceptId?: string): Promise<number> {
  return prisma.adminUser.count({
    where: {
      role: "OWNER",
      isActive: true,
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
  });
}

export async function createAdmin(input: {
  name: string;
  email: string;
  role: AdminRole;
  password: string;
}): Promise<AdminResult> {
  const email = input.email.toLowerCase();

  const clash = await prisma.adminUser.findUnique({
    where: { email },
    select: { id: true },
  });
  if (clash) {
    return {
      ok: false,
      message: "Check the highlighted fields.",
      errors: { email: "An admin already uses that address" },
    };
  }

  await prisma.adminUser.create({
    data: {
      name: input.name,
      email,
      role: input.role,
      passwordHash: await bcrypt.hash(input.password, BCRYPT_ROUNDS),
    },
  });

  return { ok: true, message: `${input.name} can now sign in.` };
}

export async function renameAdmin(
  id: string,
  input: { name: string; email: string },
): Promise<AdminResult> {
  const email = input.email.toLowerCase();

  const existing = await prisma.adminUser.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!existing) return { ok: false, message: "That admin no longer exists." };

  const clash = await prisma.adminUser.findFirst({
    where: { email, id: { not: id } },
    select: { id: true },
  });
  if (clash) {
    return {
      ok: false,
      message: "Check the highlighted fields.",
      errors: { email: "An admin already uses that address" },
    };
  }

  await prisma.adminUser.update({
    where: { id },
    data: { name: input.name, email },
  });

  return { ok: true, message: "Details saved." };
}

/**
 * Role changes refuse three things: changing your own role (an owner who
 * demotes themselves by accident cannot undo it), demoting the last active
 * owner, and a role that is not a role.
 */
export async function setAdminRole(
  id: string,
  role: AdminRole,
  actingAdminId: string,
): Promise<AdminResult> {
  if (id === actingAdminId) {
    return { ok: false, message: "Ask another owner to change your own role." };
  }

  const target = await prisma.adminUser.findUnique({
    where: { id },
    select: { role: true, isActive: true, name: true },
  });
  if (!target) return { ok: false, message: "That admin no longer exists." };
  if (target.role === role) {
    return {
      ok: true,
      message: `${target.name} is already ${role.toLowerCase()}.`,
    };
  }

  if (target.role === "OWNER" && (await activeOwnerCount(id)) === 0) {
    return {
      ok: false,
      message:
        "This is the last owner who can sign in. Promote somebody else first.",
    };
  }

  await prisma.adminUser.update({ where: { id }, data: { role } });

  return { ok: true, message: `${target.name} is now ${role.toLowerCase()}.` };
}

/**
 * Deactivating is how access is removed. It refuses to act on the acting admin
 * -- locking yourself out mid-session is never the intent -- and on the last
 * owner who can still sign in.
 */
export async function setAdminActive(
  id: string,
  isActive: boolean,
  actingAdminId: string,
): Promise<AdminResult> {
  if (id === actingAdminId && !isActive) {
    return { ok: false, message: "You cannot deactivate your own account." };
  }

  const target = await prisma.adminUser.findUnique({
    where: { id },
    select: { name: true, role: true, isActive: true },
  });
  if (!target) return { ok: false, message: "That admin no longer exists." };
  if (target.isActive === isActive) {
    return {
      ok: true,
      message: `${target.name} is already ${isActive ? "active" : "deactivated"}.`,
    };
  }

  if (
    !isActive &&
    target.role === "OWNER" &&
    (await activeOwnerCount(id)) === 0
  ) {
    return {
      ok: false,
      message:
        "This is the last owner who can sign in. Promote somebody else first.",
    };
  }

  // Deactivating revokes, and reactivating does not un-revoke. Bumping the
  // epoch is what makes "any open session is over" still true after the
  // account is eventually reopened -- isActive alone only *suspends*, because
  // auth.ts checks it per request but it is a reversible predicate, so
  // flipping it back used to revive whatever token the person still held.
  //
  // The equal-flag case returned above, so this update only runs on a real
  // transition. Incrementing unconditionally revokes on the way out and also
  // clears rows that were deactivated before this fix existed. Same intent as
  // setCustomerActive in lib/customers-admin.ts.
  await prisma.adminUser.update({
    where: { id },
    data: { isActive, sessionEpoch: { increment: 1 } },
  });

  return {
    ok: true,
    message: isActive
      ? `${target.name} can sign in again, and any session from before is over.`
      : `${target.name} is deactivated and any open session is over.`,
  };
}

/**
 * Sets a new password and ends every open session, which makes this the "sign
 * them out everywhere" button -- the one you reach for when a laptop goes
 * missing.
 *
 * The thing that ends the sessions is the `sessionEpoch` increment below, not
 * `passwordChangedAt`: that column is stamped for the admin screen to display
 * and nothing anywhere compares it to a token's issued-at. The schema says
 * "audit only" and means it.
 */
export async function resetAdminPassword(
  id: string,
  password: string,
): Promise<AdminResult> {
  const target = await prisma.adminUser.findUnique({
    where: { id },
    select: { name: true },
  });
  if (!target) return { ok: false, message: "That admin no longer exists." };

  await prisma.adminUser.update({
    where: { id },
    data: {
      passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
      passwordChangedAt: new Date(),
      // What actually ends their open sessions; see lib/auth.ts.
      sessionEpoch: { increment: 1 },
    },
  });

  return {
    ok: true,
    message: `${target.name} has a new password, and any open session is over.`,
  };
}

/**
 * Takes somebody else's two-step sign-in away, for the colleague who has lost
 * the phone and spent every recovery code.
 *
 * Never on your own account: /admin/account asks for a code before it will
 * turn it off, and an owner who could clear their own here would have a way
 * round that with nothing but the session. The last-owner rule does not apply
 * -- this grants access rather than removing it.
 */
export async function clearAdminTwoFactor(
  id: string,
  actingAdminId: string,
): Promise<AdminResult> {
  if (id === actingAdminId) {
    return {
      ok: false,
      message:
        "Turn your own two-step sign-in off from Your sign-in, which asks for a code first.",
    };
  }

  const target = await prisma.adminUser.findUnique({
    where: { id },
    select: { name: true, totpEnabledAt: true },
  });
  if (!target) return { ok: false, message: "That admin no longer exists." };
  if (!target.totpEnabledAt) {
    return {
      ok: true,
      message: `${target.name} does not use two-step sign-in.`,
    };
  }

  await clearTwoFactor(id);

  return {
    ok: true,
    message: `${target.name} signs in with their password alone now. Ask them to set it up again.`,
  };
}
