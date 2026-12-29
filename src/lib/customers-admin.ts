import "server-only";
import { connection } from "next/server";
import { prisma } from "./prisma";
import type { OrderStatus, PaymentStatus } from "./orders-admin";

/**
 * Member accounts, from the shop's side.
 *
 * Support needs this. "I cannot sign in", "where is my order", "please close
 * my account" are telephone calls, and without a screen the answer is a
 * database client. What it deliberately does not offer is a way to read
 * somebody's password or sign in as them: the portal holds nothing an admin
 * cannot already see on the order itself, so there is nothing to impersonate
 * anybody for.
 *
 * Nothing is cached, like every other admin read -- a customer list that
 * lagged behind a sign-up would be worse than useless.
 *
 * There is no delete for an account that has ordered, for the same reason
 * AdminUser has none: an order's delivery details are a snapshot on the order,
 * and the shop has to keep what it sold and to where. `isActive` is what
 * access rests on, and lib/members.ts checks it on every request, so turning
 * it off ends a live session at once.
 *
 * An account with no orders at all is different, and can be deleted or swept
 * -- see the housekeeping at the bottom of this file. Sign-up is one
 * unauthenticated POST, so without that there is no way to undo what a script
 * leaves behind, and each row holds its email address reserved for good.
 */

export type AdminCustomerRow = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  isActive: boolean;
  createdAt: Date;
  lastLoginAt: Date | null;
  orderCount: number;
};

export type AdminCustomerQuery = {
  q?: string;
  page?: number;
  pageSize?: number;
};

export type AdminCustomerPage = {
  rows: AdminCustomerRow[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
};

/** Name, email and phone: the three things somebody gives on the telephone. */
function customerWhere(query: AdminCustomerQuery) {
  const q = query.q?.trim();
  if (!q) return {};
  return {
    OR: [
      { name: { contains: q } },
      { email: { contains: q } },
      { phone: { contains: q } },
    ],
  };
}

export async function listCustomersForAdmin(
  query: AdminCustomerQuery,
): Promise<AdminCustomerPage> {
  const pageSize = Math.min(Math.max(query.pageSize ?? 25, 1), 100);
  const where = customerWhere(query);

  const total = await prisma.customer.count({ where });
  const pageCount = Math.max(Math.ceil(total / pageSize), 1);
  const page = Math.min(Math.max(query.page ?? 1, 1), pageCount);

  const rows = await prisma.customer.findMany({
    where,
    // Deactivated accounts last: they are the ones nobody is looking for.
    orderBy: [{ isActive: "desc" }, { createdAt: "desc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      isActive: true,
      createdAt: true,
      lastLoginAt: true,
      _count: { select: { orders: true } },
    },
  });

  return {
    rows: rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      isActive: row.isActive,
      createdAt: row.createdAt,
      lastLoginAt: row.lastLoginAt,
      orderCount: row._count.orders,
    })),
    total,
    page,
    pageCount,
    pageSize,
  };
}

/** The same ceiling as the other exports, for the same reason. */
export const CUSTOMER_EXPORT_LIMIT = 10_000;

export type AdminCustomerExportRow = AdminCustomerRow & {
  city: string | null;
  country: string | null;
  /** What they have actually spent, which is the reason to export this at all. */
  spentMinor: number;
};

/**
 * Every account the filter matches, with what each one has spent.
 *
 * Cancelled orders are left out of the total: a cancelled order is not money,
 * and a "best customers" list topped by somebody who ordered six times and
 * took delivery of none is worse than no list.
 */
export async function listCustomersForExport(
  query: AdminCustomerQuery,
): Promise<AdminCustomerExportRow[]> {
  const rows = await prisma.customer.findMany({
    where: customerWhere(query),
    orderBy: [{ isActive: "desc" }, { createdAt: "desc" }],
    take: CUSTOMER_EXPORT_LIMIT,
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      city: true,
      country: true,
      isActive: true,
      createdAt: true,
      lastLoginAt: true,
      orders: {
        where: { status: { not: "CANCELLED" } },
        select: { totalMinor: true },
      },
    },
  });

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    city: row.city,
    country: row.country,
    isActive: row.isActive,
    createdAt: row.createdAt,
    lastLoginAt: row.lastLoginAt,
    orderCount: row.orders.length,
    spentMinor: row.orders.reduce((sum, order) => sum + order.totalMinor, 0),
  }));
}

export type AdminCustomerDetail = AdminCustomerRow & {
  address: string[];
  passwordChangedAt: Date | null;
  /** What the shop has collected from this account, cancellations aside. */
  paidMinor: number;
  dueMinor: number;
  orders: {
    number: string;
    placedAt: Date;
    status: OrderStatus;
    paymentStatus: PaymentStatus;
    totalMinor: number;
  }[];
};

export async function getCustomerForAdmin(
  id: string,
): Promise<AdminCustomerDetail | null> {
  const row = await prisma.customer.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      isActive: true,
      createdAt: true,
      lastLoginAt: true,
      passwordChangedAt: true,
      address1: true,
      address2: true,
      city: true,
      state: true,
      postalCode: true,
      country: true,
      orders: {
        orderBy: { placedAt: "desc" },
        take: 100,
        select: {
          number: true,
          placedAt: true,
          status: true,
          paymentStatus: true,
          totalMinor: true,
        },
      },
    },
  });

  if (!row) return null;

  let paidMinor = 0;
  let dueMinor = 0;
  for (const order of row.orders) {
    if (order.paymentStatus === "PAID") paidMinor += order.totalMinor;
    else if (order.status !== "CANCELLED") dueMinor += order.totalMinor;
  }

  // The saved address, as the lines you would write on a parcel. Every part
  // is optional on an account, so a half-filled one yields a short list
  // rather than a line of stray commas.
  const city = [row.city, row.state].filter(Boolean).join(", ");
  const address = [
    row.address1,
    row.address2,
    [city, row.postalCode].filter(Boolean).join(" "),
    row.country,
  ].filter((line): line is string => Boolean(line && line.trim() !== ""));

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    isActive: row.isActive,
    createdAt: row.createdAt,
    lastLoginAt: row.lastLoginAt,
    passwordChangedAt: row.passwordChangedAt,
    orderCount: row.orders.length,
    address,
    paidMinor,
    dueMinor,
    orders: row.orders,
  };
}

export type AdminCustomerResult =
  | { ok: true; message: string }
  | { ok: false; message: string };

/**
 * Closes or reopens an account.
 *
 * Closing bumps `sessionEpoch` as well as clearing `isActive`. Either alone
 * would do it -- lib/members.ts checks both -- but bumping the epoch means
 * that reopening the account later does not hand back the session token
 * somebody was holding when it was closed.
 *
 * The orders stay exactly where they are, attached and visible to the shop.
 * An account is a way in, not the record of what was bought.
 */
export async function setCustomerActive(
  id: string,
  isActive: boolean,
): Promise<AdminCustomerResult> {
  const target = await prisma.customer.findUnique({
    where: { id },
    select: { name: true, isActive: true },
  });
  if (!target) return { ok: false, message: "That account no longer exists." };

  if (target.isActive === isActive) {
    return {
      ok: true,
      message: `${target.name}'s account is already ${isActive ? "open" : "closed"}.`,
    };
  }

  // Unconditional, where this used to bump only on the way out. The
  // equal-flag case returned above, so it still only fires on a real
  // transition -- and incrementing on the way back in as well covers rows
  // closed before this was unconditional, whose epochs were never advanced.
  await prisma.customer.update({
    where: { id },
    data: { isActive, sessionEpoch: { increment: 1 } },
  });

  return {
    ok: true,
    message: isActive
      ? `${target.name} can sign in again, and any session from before is over.`
      : `${target.name}'s account is closed and any open session is over.`,
  };
}

// ------------------------------------------------- accounts nobody is using

/**
 * Housekeeping for accounts nobody is using.
 *
 * The note at the top of this file says there is no delete, and that stays
 * true for an account that has bought something: the shop has to keep what it
 * sold and to where. That reason does not reach an account with no orders at
 * all -- and signing up takes one unauthenticated POST, so without this there
 * is no way inside the product to undo what a script leaves behind, and every
 * address it claimed stays reserved in `Customer.email` for good.
 *
 * Safe by the schema's own design: `Order.customerId` is nullable and the
 * relation is `onDelete: SetNull`, and every order carries its own
 * customerName/email/phone/address snapshot, so nothing here can remove a
 * sales record even by mistake. The `orders: { none: {} }` clause is belt and
 * braces on top of that.
 *
 * Uncached, with `await connection()`, like every other admin read.
 */

export type UnusedAccountStats = {
  total: number;
  /** What a sweep at this threshold would remove. Shown before it runs. */
  stale: number;
};

/**
 * Never ordered, and created before the cutoff.
 *
 * Deliberately no `lastLoginAt: null` clause: registerMember stamps
 * `lastLoginAt` at creation, so that condition would match no registered row
 * at all. Comparing `lastLoginAt` with `createdAt` is how "never signed in
 * since sign-up" would be expressed, if that is ever wanted as a separate
 * condition.
 */
function unusedWhere(cutoff: Date) {
  return {
    orders: { none: {} },
    createdAt: { lt: cutoff },
  };
}

function cutoffFor(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

export async function getUnusedAccountStats(
  days: number,
): Promise<UnusedAccountStats> {
  await connection();

  const [total, stale] = await Promise.all([
    prisma.customer.count(),
    prisma.customer.count({ where: unusedWhere(cutoffFor(days)) }),
  ]);

  return { total, stale };
}

export async function sweepUnusedAccounts(
  days: number,
): Promise<{ deleted: number }> {
  await connection();

  const { count } = await prisma.customer.deleteMany({
    where: unusedWhere(cutoffFor(days)),
  });
  return { deleted: count };
}

/**
 * Removes one account that has never bought anything.
 *
 * Guarded by the order count here rather than by the caller's judgement: an
 * account with a single order is refused even if the screen offered the
 * button, because a Server Action is reachable by direct POST whatever the
 * screen renders. Deleting it releases the email address, which is half the
 * point -- a closed account keeps its address reserved, so the person can
 * never sign up again with it.
 */
export async function deleteUnusedCustomer(
  id: string,
): Promise<AdminCustomerResult> {
  await connection();

  const target = await prisma.customer.findUnique({
    where: { id },
    select: { name: true, _count: { select: { orders: true } } },
  });
  if (!target) return { ok: false, message: "That account no longer exists." };

  if (target._count.orders > 0) {
    return {
      ok: false,
      message:
        "That account has orders, so it stays. Close it instead -- the orders have to be kept.",
    };
  }

  await prisma.customer.delete({ where: { id } });

  return {
    ok: true,
    message: `${target.name}'s account is deleted and the address is free again.`,
  };
}
