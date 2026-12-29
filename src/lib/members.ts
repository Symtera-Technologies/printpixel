import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "./prisma";
import {
  MEMBER_LOGIN_PATH,
  createMemberSession,
  readMemberSession,
} from "./member-session";
import { hasTracking, lookupOrderReceipt, readReceipts, type OrderTracking } from "./orders";
import { clientKey, rateLimit, resetRateLimit } from "./rate-limit";
import type { MemberProfileInput } from "./validation";

/**
 * Member accounts: the data-access layer for the customer portal.
 *
 * The shop still sells to guests, and an account is not a prerequisite for
 * anything. What it adds is continuity -- the orders a person has placed, in
 * one list, from any device -- which the receipt cookie cannot give them.
 *
 * Three rules are worth stating because they are what the rest of the file is
 * arranged around:
 *
 * 1. **An email address is not proof of anything.** There is no verification
 *    mail in this shop, so signing up as somebody@example.com proves only
 *    that you can type. Orders are therefore never attached by matching the
 *    email on them. They are attached when a signed-in member checks out,
 *    when the browser already holds the receipt cookie for them, or when
 *    somebody passes the same number-plus-contact check /order/lookup asks
 *    for. Each of those is evidence; an email is not.
 *
 * 2. **Nothing here is cached.** Who may see whose orders is a security fact
 *    and a stale answer is the wrong kind of wrong. `await connection()`
 *    keeps the uncached reads out of prerendering, as in lib/admins.ts.
 *
 * 3. **Every read is scoped by customerId in the WHERE clause**, not filtered
 *    afterwards. An order fetched by number and then checked in JavaScript is
 *    one refactor away from being an order fetched by number.
 */

export type CurrentMember = {
  id: string;
  name: string;
  email: string;
};

const BCRYPT_ROUNDS = 12;

/**
 * Same dummy as the admin login, and for the same reason: comparing against
 * it when the email is unknown makes a missing account and a wrong password
 * take about the same time to refuse, so the form cannot be used to find out
 * which addresses have accounts.
 */
const DUMMY_HASH =
  "$2b$12$C6UzMDM.H6dfI/f/IKcEe.e2VkaRqkFr5qWuMmFC/dWOqYdWhXO1u";

/**
 * Three budgets, because one key cannot do three jobs.
 *
 * LOGIN_LIMIT is the typo allowance. It stays keyed by the typed address, for
 * the reason the original comment gave: one person fumbling their own password
 * must not lock out everybody behind the same egress. That part was right.
 *
 * LOGIN_SOURCE_LIMIT is the part that was missing -- a counter with nothing
 * from the form in it. Keyed on the typed address alone, "ten attempts" meant
 * ten attempts *per address the caller felt like typing*, so trying one
 * password against a thousand addresses never reached any ceiling: the exact
 * credential-stuffing run this limit claims to make useless. It is checked
 * before the row read and before bcrypt, so it also bounds the cost-12
 * comparison an unknown address still pays through DUMMY_HASH.
 *
 * It is only present when a trusted proxy attributed the request, because
 * clientKey() will not invent an identity from a header the caller wrote --
 * which is why the address budget below has to carry the bound on its own.
 *
 * The address budget forgets its whole window on a correct password, so a
 * stranger guessing at one member's address can never lock that member out of
 * their own account.
 */
const LOGIN_LIMIT = 10;
const LOGIN_SOURCE_LIMIT = 30;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;

/**
 * Sign-ups per attributed caller per hour. A person needs one; a script wants
 * thousands, and every one of them reserves an address that nothing hands back
 * until an owner sweeps it (lib/customers-admin.ts).
 *
 * The per-address budget is the half that works without attribution, and its
 * job is narrower: stop somebody hammering one address. It is deliberately not
 * the bound on walking a *list* of addresses -- one request each, which only
 * the caller budget above can see -- so it is set where it inconveniences
 * nobody legitimate rather than as tight as it will go. Ten minutes, because a
 * person who mistypes their own password twice and tries again should not meet
 * an hour-long refusal.
 */
const REGISTER_LIMIT = 5;
const REGISTER_WINDOW_MS = 60 * 60 * 1000;
const REGISTER_ADDRESS_LIMIT = 5;
const REGISTER_ADDRESS_WINDOW_MS = 10 * 60 * 1000;

/** Current-password attempts per account per window. The unauthenticated
 *  sign-in twin has had one of these since it was written; this is the same
 *  bound on the side of the authentication gate that does twice the bcrypt
 *  work and guards the one re-authentication check members have. */
const PASSWORD_CHANGE_LIMIT = 5;
const PASSWORD_CHANGE_WINDOW_MS = 10 * 60 * 1000;

/** One sentence for every over-budget refusal, so no limiter becomes an
 *  account-existence oracle. */
function tooManyAttempts(retryAfterSeconds: number): {
  ok: false;
  message: string;
} {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return {
    ok: false,
    message: `Too many attempts. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`,
  };
}

/**
 * Only the query is memoised, keyed by id -- the cookie read is deliberately
 * left out. A Server Action runs the action and then re-renders the route in
 * the same request, and a memo spanning both phases makes `cookies()`
 * re-enter with the other phase's store, which trips a Next.js invariant.
 * The long version is in lib/auth.ts, which learned it the hard way.
 */
const loadMemberById = cache(
  async (
    customerId: string,
  ): Promise<
    (CurrentMember & { isActive: boolean; sessionEpoch: number }) | null
  > => {
    const member = await prisma.customer.findUnique({
      where: { id: customerId },
      select: {
        id: true,
        name: true,
        email: true,
        isActive: true,
        sessionEpoch: true,
      },
    });
    return member ?? null;
  },
);

/**
 * The signed-in member, or null.
 *
 * Three ways a valid token stops working, all checked here rather than at
 * expiry: the row is gone, the row is deactivated, or the token's epoch is
 * behind the row's -- which is how changing a password ends every other
 * session exactly, with no clock involved.
 */
export async function getCurrentMember(): Promise<CurrentMember | null> {
  const session = await readMemberSession();
  if (!session) return null;

  const member = await loadMemberById(session.customerId);
  if (!member || !member.isActive) return null;
  if (member.sessionEpoch !== session.epoch) return null;

  return { id: member.id, name: member.name, email: member.email };
}

/** The signed-in member, or the sign-in page. */
export async function requireMember(): Promise<CurrentMember> {
  const member = await getCurrentMember();
  if (!member) redirect(MEMBER_LOGIN_PATH);
  return member;
}

export type MemberResult =
  | { ok: true; message: string }
  | { ok: false; message: string; errors?: Record<string, string> };

/**
 * Signing up and signing in answer with a count rather than a sentence,
 * because both end in a redirect: the caller cannot render a message it is
 * about to navigate away from. The count rides along in the URL so the
 * portal can say what just happened, which matters -- orders appearing in an
 * account unannounced looks like the shop knowing more than it was told.
 */
export type MemberSignInResult =
  | { ok: true; attached: number }
  | { ok: false; message: string; errors?: Record<string, string> };

// ------------------------------------------------------------ signing up & in

/**
 * Attaches the orders this browser can already prove it placed.
 *
 * The receipt cookie is the shop's own evidence of ownership -- it is what
 * /order/[number] itself trusts -- so a member who holds it is entitled to
 * exactly what this does. Orders that already belong to somebody are left
 * alone: a shared machine must not move one person's order into another
 * person's account.
 *
 * Returns how many were attached, so the screen can say so rather than
 * silently appearing to know things about the visitor.
 */
async function attachReceiptOrders(customerId: string): Promise<number> {
  const numbers = await readReceipts();
  if (numbers.length === 0) return 0;

  const { count } = await prisma.order.updateMany({
    where: { number: { in: numbers }, customerId: null },
    data: { customerId },
  });
  return count;
}

/**
 * Says nothing about whether the address is already known.
 *
 * Sign-in and /order/lookup have been deliberately vague all along, and this
 * form was the one place that answered -- which made it an account-existence
 * oracle for anybody holding a list of addresses. This is the same sentence
 * every other registration refusal gets, and it sends the person to the
 * sign-in form either way, which is where they need to be if the address
 * really is theirs.
 */
const REGISTER_REFUSED =
  "We could not create an account with those details. If you have signed up before, sign in instead.";

/**
 * True when Prisma refused a write because the email is already taken.
 *
 * P2002 is the unique-constraint code. Which constraint fired is named in two
 * different places depending on how Prisma reached the database: the classic
 * engine fills `meta.target` with the column names, while a driver adapter
 * (this app uses @prisma/adapter-mariadb) leaves `target` undefined and
 * reports the index under `meta.driverAdapterError.cause.constraint.index` --
 * "Customer_email_key" here. Reading only `target` is what made a duplicate
 * sign-up throw past this guard and answer 500 instead of refusing.
 *
 * Checking the name at all is so this cannot quietly swallow a different
 * clash if another unique index is added to Customer later. If neither shape
 * names anything -- a third error shape from some future version -- treat the
 * P2002 as the email anyway: `email` is the only unique index on this table
 * besides the cuid primary key, so a vague refusal is both correct and the
 * safer failure than a 500 that leaks a stack trace into the log.
 */
function isDuplicateEmail(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as {
    code?: unknown;
    meta?: {
      target?: unknown;
      driverAdapterError?: {
        cause?: { constraint?: { index?: unknown; fields?: unknown } };
      };
    };
  };
  if (candidate.code !== "P2002") return false;

  const named: string[] = [];
  const target = candidate.meta?.target;
  if (Array.isArray(target)) named.push(...target.map((part) => String(part)));
  else if (typeof target === "string") named.push(target);

  const constraint = candidate.meta?.driverAdapterError?.cause?.constraint;
  if (typeof constraint?.index === "string") named.push(constraint.index);
  if (Array.isArray(constraint?.fields)) {
    named.push(...constraint.fields.map((part) => String(part)));
  }

  if (named.length === 0) return true;
  return named.some((name) => name.toLowerCase().includes("email"));
}

export async function registerMember(input: {
  name: string;
  email: string;
  password: string;
}): Promise<MemberSignInResult> {
  const email = input.email.toLowerCase();
  const caller = await clientKey("member-register");

  // Two budgets, for two different jobs. The caller budget bounds how many
  // accounts one host can create -- each one reserves an address nothing hands
  // back on its own -- and is absent when no trusted proxy attributed the
  // request. The address budget bounds repeated probing of one address, and is
  // always present, because it needs no attribution to be meaningful.
  if (caller !== null) {
    const perCaller = rateLimit(caller, REGISTER_LIMIT, REGISTER_WINDOW_MS);
    if (!perCaller.allowed) return tooManyAttempts(perCaller.retryAfterSeconds);
  }

  const perAddress = rateLimit(
    `member-register:${email}`,
    REGISTER_ADDRESS_LIMIT,
    REGISTER_ADDRESS_WINDOW_MS,
  );
  if (!perAddress.allowed) {
    return tooManyAttempts(perAddress.retryAfterSeconds);
  }

  // Hashed before anything is decided, so a refusal and an acceptance cost the
  // same. The pre-insert lookup that used to stand here returned ahead of this
  // line, which handed the same answer back as a timing difference even once
  // the wording was made vague.
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);

  // The unique index is the arbiter, not a check-then-insert: it is the last
  // trusted decision point, it cannot disagree with itself under a race, and
  // it answers in the same breath as the write. This also removes the
  // non-atomic check-then-insert that made two simultaneous sign-ups for one
  // address throw out of the action instead of returning a refusal.
  let member: { id: string; email: string; sessionEpoch: number };
  try {
    member = await prisma.customer.create({
      data: {
        name: input.name,
        email,
        passwordHash,
        lastLoginAt: new Date(),
      },
      select: { id: true, email: true, sessionEpoch: true },
    });
  } catch (error) {
    if (isDuplicateEmail(error)) {
      return { ok: false, message: REGISTER_REFUSED };
    }
    throw error;
  }

  const attached = await attachReceiptOrders(member.id);

  await createMemberSession({
    customerId: member.id,
    email: member.email,
    epoch: member.sessionEpoch,
  });

  return { ok: true, attached };
}

export async function signInMember(input: {
  email: string;
  password: string;
}): Promise<MemberSignInResult> {
  const email = input.email.toLowerCase();
  const addressKey = `member-login:${email}`;
  const caller = await clientKey("member-login");

  // Nothing from the body is in this key, so cycling the address cannot start
  // a fresh window. Checked first: a spray costs a map lookup per attempt and
  // never reaches the database or bcrypt. Absent when no trusted proxy
  // attributed the request -- see the note on the limits above.
  if (caller !== null) {
    const source = rateLimit(caller, LOGIN_SOURCE_LIMIT, LOGIN_WINDOW_MS);
    if (!source.allowed) return tooManyAttempts(source.retryAfterSeconds);
  }

  // The typo allowance, now keyed on the typed address alone so it bounds a
  // run at one account from many callers too. It counts every attempt and
  // forgets the whole window on success (below), which comes to the same thing
  // as counting failures and is what keeps it from becoming a lockout a
  // stranger can aim at a member's own account.
  const perAddress = rateLimit(addressKey, LOGIN_LIMIT, LOGIN_WINDOW_MS);
  if (!perAddress.allowed) {
    return tooManyAttempts(perAddress.retryAfterSeconds);
  }

  const member = await prisma.customer.findUnique({
    where: { email },
    select: {
      id: true,
      email: true,
      isActive: true,
      sessionEpoch: true,
      passwordHash: true,
    },
  });

  const passwordMatches = await bcrypt.compare(
    input.password,
    member?.passwordHash ?? DUMMY_HASH,
  );

  // Deliberately vague: saying which half was wrong turns the form into an
  // account enumerator.
  if (!member || !passwordMatches) {
    return { ok: false, message: "Those details do not match an account." };
  }

  // Only said once the password was right, so it tells an attacker nothing
  // they did not already have.
  if (!member.isActive) {
    return {
      ok: false,
      message: "That account has been closed. Please get in touch with us.",
    };
  }

  // The right password, so the attempts counted against this address were not
  // this member's problem. Clearing is reachable precisely because the address
  // budget above never refuses a correct password -- it only counts the ones
  // that failed.
  resetRateLimit(addressKey);

  await prisma.customer.update({
    where: { id: member.id },
    data: { lastLoginAt: new Date() },
  });

  const attached = await attachReceiptOrders(member.id);

  await createMemberSession({
    customerId: member.id,
    email: member.email,
    epoch: member.sessionEpoch,
  });

  return { ok: true, attached };
}

// ------------------------------------------------------------------- the self

export type MemberProfile = MemberProfileInput & { email: string };

export async function getMemberProfile(
  customerId: string,
): Promise<MemberProfile | null> {
  await connection();

  const row = await prisma.customer.findUnique({
    where: { id: customerId },
    select: {
      email: true,
      name: true,
      phone: true,
      address1: true,
      address2: true,
      city: true,
      state: true,
      postalCode: true,
      country: true,
    },
  });
  if (!row) return null;

  // Null and "" mean the same thing to a form, and a form is the only thing
  // that reads this.
  return {
    email: row.email,
    name: row.name,
    phone: row.phone ?? "",
    address1: row.address1 ?? "",
    address2: row.address2 ?? "",
    city: row.city ?? "",
    state: row.state ?? "",
    postalCode: row.postalCode ?? "",
    country: row.country ?? "",
  };
}

/**
 * Saves the member's own details.
 *
 * The email is not here on purpose. Changing the address an account signs in
 * with is an account-recovery question, and without a verification mail to
 * confirm the new address it would be a way to lock yourself out -- or, if
 * somebody else has the laptop, to lock you out. Support changes it.
 */
export async function updateMemberProfile(
  customerId: string,
  input: MemberProfileInput,
): Promise<MemberResult> {
  const blank = (value: string) => (value.trim() === "" ? null : value);

  await prisma.customer.update({
    where: { id: customerId },
    data: {
      name: input.name,
      phone: blank(input.phone),
      address1: blank(input.address1),
      address2: blank(input.address2),
      city: blank(input.city),
      state: blank(input.state),
      postalCode: blank(input.postalCode),
      country: blank(input.country),
    },
  });

  return { ok: true, message: "Your details are saved." };
}

/**
 * Changes the password, and ends every other session.
 *
 * Bumping `sessionEpoch` is what does it -- the same mechanism as the admin
 * reset. A new cookie is written for this browser straight afterwards, so the
 * person doing it stays signed in and everybody else holding their token does
 * not.
 */
export async function changeMemberPassword(
  customerId: string,
  current: string,
  next: string,
): Promise<MemberResult> {
  // Before the row read and before either bcrypt call. Keyed on the id from
  // the session rather than on clientKey(), so no forwarded header can move
  // the bucket and one member's attempts cannot spend another principal's
  // budget. Counted on every attempt, so a correct `current` cannot loop the
  // two-hash success path either.
  //
  // This bounds two things at once: the current-password check is the only
  // re-authentication members have, and without a budget whoever holds a
  // borrowed cookie could guess it without limit -- at one cost-12 comparison
  // per try on the thread that renders the storefront.
  const budget = rateLimit(
    `member-password:${customerId}`,
    PASSWORD_CHANGE_LIMIT,
    PASSWORD_CHANGE_WINDOW_MS,
  );
  if (!budget.allowed) return tooManyAttempts(budget.retryAfterSeconds);

  const member = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { email: true, passwordHash: true },
  });
  if (!member) return { ok: false, message: "That account no longer exists." };

  const matches = await bcrypt.compare(current, member.passwordHash);
  if (!matches) {
    return {
      ok: false,
      message: "Check the highlighted fields.",
      errors: { current: "That is not your current password" },
    };
  }

  const updated = await prisma.customer.update({
    where: { id: customerId },
    data: {
      passwordHash: await bcrypt.hash(next, BCRYPT_ROUNDS),
      passwordChangedAt: new Date(),
      sessionEpoch: { increment: 1 },
    },
    select: { sessionEpoch: true },
  });

  await createMemberSession({
    customerId,
    email: member.email,
    epoch: updated.sessionEpoch,
  });

  return {
    ok: true,
    message:
      "Password changed. Anywhere else you were signed in has been signed out.",
  };
}

// ----------------------------------------------------------------- the orders

/**
 * One piece of artwork on an order line: the side and placement the shopper
 * chose, and the rectangle it was fitted into on the mockup's 1000 x 1000
 * canvas. All of it is the order's own snapshot (OrderItemPrint), so a
 * product edited or deleted since still draws the job as it was taken.
 */
export type MemberOrderPrint = {
  id: string;
  side: string;
  sideLabel: string;
  placement: string;
  x: number;
  y: number;
  w: number;
  h: number;
  previewPath: string;
};

const PRINTS_SELECT = {
  orderBy: { position: "asc" },
  select: {
    id: true,
    side: true,
    sideLabel: true,
    placement: true,
    x: true,
    y: true,
    w: true,
    h: true,
    previewPath: true,
  },
} as const;

/** An order line that carries artwork, with just enough to draw it. */
export type MemberPrintedLine = {
  id: string;
  productName: string;
  variantLabel: string;
  mockup: string | null;
  prints: MemberOrderPrint[];
};

function printedLines(items: MemberPrintedLine[]): MemberPrintedLine[] {
  return items
    .filter((item) => item.prints.length > 0)
    .map(({ id, productName, variantLabel, mockup, prints }) => ({
      id,
      productName,
      variantLabel,
      mockup,
      prints,
    }));
}

export type MemberOrderRow = {
  number: string;
  placedAt: Date;
  status: string;
  paymentStatus: string;
  paymentMethod: string;
  totalMinor: number;
  itemCount: number;
  /** The first line's name, for a one-glance "which order was that". */
  summary: string;
  /** The lines with artwork on them; empty for an order of plain goods. */
  printed: MemberPrintedLine[];
  tracking: OrderTracking;
  hasTracking: boolean;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  paidAt: Date | null;
};

function toTracking(row: {
  trackingCarrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
}): OrderTracking {
  return {
    carrier: row.trackingCarrier,
    number: row.trackingNumber,
    url: row.trackingUrl,
  };
}

/**
 * Every order in this account, newest first.
 *
 * No paging. A member portal for a shop this size is a handful of orders, and
 * a "load more" button that nobody ever reaches is a feature with a
 * maintenance cost and no readers. The ceiling is there so that a pathological
 * account cannot render a thousand rows into one response.
 */
export async function listMemberOrders(
  customerId: string,
  limit = 100,
): Promise<MemberOrderRow[]> {
  await connection();

  const rows = await prisma.order.findMany({
    where: { customerId },
    orderBy: { placedAt: "desc" },
    take: limit,
    select: {
      number: true,
      placedAt: true,
      status: true,
      paymentStatus: true,
      paymentMethod: true,
      totalMinor: true,
      trackingCarrier: true,
      trackingNumber: true,
      trackingUrl: true,
      shippedAt: true,
      deliveredAt: true,
      cancelledAt: true,
      paidAt: true,
      items: {
        orderBy: { productName: "asc" },
        select: {
          id: true,
          productName: true,
          variantLabel: true,
          qty: true,
          mockup: true,
          prints: PRINTS_SELECT,
        },
      },
    },
  });

  return rows.map((row) => {
    const tracking = toTracking(row);
    const itemCount = row.items.reduce((sum, item) => sum + item.qty, 0);
    const first = row.items[0]?.productName ?? "Order";
    const rest = row.items.length - 1;

    return {
      number: row.number,
      placedAt: row.placedAt,
      status: row.status,
      paymentStatus: row.paymentStatus,
      paymentMethod: row.paymentMethod,
      totalMinor: row.totalMinor,
      itemCount,
      summary: rest > 0 ? `${first} and ${rest} more` : first,
      printed: printedLines(row.items),
      tracking,
      hasTracking: hasTracking(tracking),
      shippedAt: row.shippedAt,
      deliveredAt: row.deliveredAt,
      cancelledAt: row.cancelledAt,
      paidAt: row.paidAt,
    };
  });
}

export type MemberOrderDetail = MemberOrderRow & {
  customerName: string;
  email: string;
  phone: string;
  address: string[];
  notes: string | null;
  subtotalMinor: number;
  shippingMinor: number;
  discountMinor: number;
  items: {
    id: string;
    productName: string;
    variantLabel: string;
    sku: string;
    unitPriceMinor: number;
    qty: number;
    lineTotalMinor: number;
    imagePath: string | null;
    /** Mockup key the product had when ordered; null for plain goods. */
    mockup: string | null;
    /** The shopper's own note to the print room for this line. */
    notes: string | null;
    prints: MemberOrderPrint[];
    /** Set only while the product is still published, so "Order again"
     *  never links to a page that would be a 404. */
    productSlug: string | null;
  }[];
  /** What happened to the parcel, and when. Built from the order's own
   *  timestamps -- see timelineOf(). */
  timeline: { label: string; at: Date }[];
};

/**
 * The customer's view of what happened, built from the order's own
 * timestamps rather than from its OrderEvent rows.
 *
 * The event log is the wrong source for this, twice over. Its messages are
 * written for the shop -- "PENDING to CONFIRMED by Asma", "customer called,
 * asked to deliver after six", "Could not email the shipping notice" -- and
 * showing them would hand out staff names and internal notes. And it is a
 * log, so a corrected mistake appears as two entries. The timestamps say the
 * same thing in the customer's language and cannot leak anything, because
 * they are not prose.
 */
function timelineOf(order: {
  placedAt: Date;
  paidAt: Date | null;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
}): { label: string; at: Date }[] {
  const steps: { label: string; at: Date | null }[] = [
    { label: "Order placed", at: order.placedAt },
    { label: "Shipped", at: order.shippedAt },
    { label: "Delivered", at: order.deliveredAt },
    { label: "Payment received", at: order.paidAt },
    { label: "Cancelled", at: order.cancelledAt },
  ];

  return steps
    .filter((step): step is { label: string; at: Date } => step.at !== null)
    .sort((left, right) => left.at.getTime() - right.at.getTime());
}

/**
 * One order, if it belongs to this member.
 *
 * `customerId` is in the WHERE clause, so "not yours" and "no such order"
 * are the same answer -- null -- and the page cannot be used to find out
 * which order numbers exist.
 */

export async function getMemberOrder(
  customerId: string,
  number: string,
): Promise<MemberOrderDetail | null> {
  await connection();

  const row = await prisma.order.findFirst({
    where: { number, customerId },
    select: {
      number: true,
      placedAt: true,
      status: true,
      paymentStatus: true,
      paymentMethod: true,
      totalMinor: true,
      subtotalMinor: true,
      shippingMinor: true,
      discountMinor: true,
      trackingCarrier: true,
      trackingNumber: true,
      trackingUrl: true,
      shippedAt: true,
      deliveredAt: true,
      cancelledAt: true,
      paidAt: true,
      customerName: true,
      email: true,
      phone: true,
      address1: true,
      address2: true,
      city: true,
      state: true,
      postalCode: true,
      country: true,
      notes: true,
      items: {
        orderBy: { productName: "asc" },
        select: {
          id: true,
          productName: true,
          variantLabel: true,
          sku: true,
          unitPriceMinor: true,
          qty: true,
          lineTotalMinor: true,
          imagePath: true,
          mockup: true,
          notes: true,
          prints: PRINTS_SELECT,
          variant: {
            select: { product: { select: { slug: true, status: true } } },
          },
        },
      },
    },
  });

  if (!row) return null;

  const tracking = toTracking(row);
  const itemCount = row.items.reduce((sum, item) => sum + item.qty, 0);
  const first = row.items[0]?.productName ?? "Order";
  const rest = row.items.length - 1;

  return {
    number: row.number,
    placedAt: row.placedAt,
    status: row.status,
    paymentStatus: row.paymentStatus,
    paymentMethod: row.paymentMethod,
    totalMinor: row.totalMinor,
    subtotalMinor: row.subtotalMinor,
    shippingMinor: row.shippingMinor,
    discountMinor: row.discountMinor,
    itemCount,
    summary: rest > 0 ? `${first} and ${rest} more` : first,
    printed: printedLines(row.items),
    tracking,
    hasTracking: hasTracking(tracking),
    shippedAt: row.shippedAt,
    deliveredAt: row.deliveredAt,
    cancelledAt: row.cancelledAt,
    paidAt: row.paidAt,
    customerName: row.customerName,
    email: row.email,
    phone: row.phone,
    address: [
      row.address1,
      row.address2,
      `${row.city}, ${row.state} ${row.postalCode}`,
      row.country,
    ].filter((line): line is string => Boolean(line)),
    notes: row.notes,
    // The variant is a live reference (null once deleted); everything else
    // on the line is the order's snapshot.
    items: row.items.map(({ variant, ...item }) => ({
      ...item,
      productSlug:
        variant?.product.status === "PUBLISHED" ? variant.product.slug : null,
    })),
    timeline: timelineOf(row),
  };
}

/**
 * What the account owes and has paid, which for a cash-on-delivery shop is
 * the whole of "payments": there is no gateway, no stored card and no
 * transaction ledger -- only each order's own state.
 *
 * Cancelled orders are left out of both figures. Nothing is collected for a
 * cancelled order, so counting it as outstanding would be a bill the shop is
 * not sending.
 */
export type MemberPaymentSummary = {
  paidMinor: number;
  dueMinor: number;
  refundedMinor: number;
  orders: MemberOrderRow[];
};

export async function getMemberPayments(
  customerId: string,
): Promise<MemberPaymentSummary> {
  const orders = await listMemberOrders(customerId);

  let paidMinor = 0;
  let dueMinor = 0;
  let refundedMinor = 0;

  for (const order of orders) {
    if (order.paymentStatus === "PAID") paidMinor += order.totalMinor;
    else if (order.paymentStatus === "REFUNDED") {
      refundedMinor += order.totalMinor;
    } else if (order.status !== "CANCELLED") dueMinor += order.totalMinor;
  }

  return { paidMinor, dueMinor, refundedMinor, orders };
}

/**
 * Attaches an older guest order to this account.
 *
 * The proof required is exactly /order/lookup's: the order number plus the
 * email or phone that is on the order. That is deliberate -- anybody who can
 * pass that check can already read the whole receipt, address and all, so
 * attaching it to their account grants nothing further. The rate limit and
 * the identical-refusal wording come along with it, which is the other reason
 * to call it rather than re-implement it.
 *
 * It does NOT require the order's email to match the account's. A person who
 * ordered something to be delivered to a relative, or who has since changed
 * address, is the normal case; the contact check is what establishes
 * ownership, not the coincidence of two strings matching.
 */
export async function claimOrderForMember(
  customerId: string,
  number: string,
  contact: string,
): Promise<MemberResult> {
  const found = await lookupOrderReceipt(number, contact);
  if (!found.ok) return { ok: false, message: found.message };

  // The ownership test lives in the write, not in a decision taken on a read
  // that nothing holds -- the same shape attachReceiptOrders uses above.
  // Whichever claim commits first wins; every later one matches no rows and is
  // refused. Read-then-write here meant two claims that both saw NULL both
  // committed, and the second silently replaced the first owner.
  const { count } = await prisma.order.updateMany({
    where: { number: found.number, customerId: null },
    data: { customerId },
  });

  if (count === 0) {
    // Either it was never there, or somebody already holds it. Read once more
    // to say which -- and because this read now decides only the wording, a
    // change after it cannot move anything.
    const order = await prisma.order.findUnique({
      where: { number: found.number },
      select: { customerId: true },
    });
    if (!order) return { ok: false, message: "That order no longer exists." };

    if (order.customerId === customerId) {
      return { ok: true, message: `Order ${found.number} is already yours.` };
    }

    // Somebody else's account holds it. The lookup check passed, so they can
    // still read the receipt -- but moving an order between accounts is a
    // support decision, not a form submission.
    return {
      ok: false,
      message:
        "That order is already attached to another account. Get in touch and we will sort it out.",
    };
  }

  return { ok: true, message: `Order ${found.number} is now in your account.` };
}
