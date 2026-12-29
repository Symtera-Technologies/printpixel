import "server-only";
import { cookies } from "next/headers";
import { after, connection } from "next/server";
import { randomInt } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "./prisma";
import { findCartId, getCart, shippingMinorFor } from "./cart";
import {
  lineCeiling,
  lineFloor,
  orderLimitMessage,
  type OrderLimits,
} from "./limits";
import { sendOrderPlacedMail } from "./order-mail";
import { clientKey, firstRefusal, resetRateLimit } from "./rate-limit";
import { getSettings } from "./settings";
import { syncProductRollup } from "./rollup";
import { SIGNING_ALGORITHM, signingKey } from "./signing";
import type { CheckoutInput } from "./validation";

/**
 * Placing and reading an order.
 *
 * Payment is cash on delivery, so there is no gateway and no payment step: an
 * order is created straight away as PENDING/UNPAID and the courier collects.
 * That makes stock the only scarce thing in this flow, and the only thing that
 * can go wrong between the cart and the order.
 */

const RECEIPT_COOKIE_NAME = "order_receipts";
const RECEIPT_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days
/** How many recent orders one browser can keep access to. */
const RECEIPT_LIMIT = 20;

/**
 * Order numbers a customer has to read out over the phone, so: no ambiguous
 * characters (no I/O/0/1), and uppercase. The random tail is what keeps them
 * from being guessable -- an order number is half of what gets you a receipt.
 *
 * Exported because the WooCommerce importer mints numbers through it too: an
 * imported order has to be indistinguishable in shape from a real one, or
 * lookupOrderReceipt -- which tests that shape before it touches the database
 * -- would refuse every one of them, and the customer could neither read their
 * receipt nor claim the order into an account.
 */
const NUMBER_ALPHABET = "ACDEFGHJKLMNPQRTUVWXY2345679";

export function orderNumber(now: Date): string {
  const stamp = [
    String(now.getFullYear() % 100).padStart(2, "0"),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("");

  let tail = "";
  for (let index = 0; index < 6; index += 1) {
    tail += NUMBER_ALPHABET[randomInt(NUMBER_ALPHABET.length)];
  }
  return `ORD-${stamp}-${tail}`;
}

// ------------------------------------------------------------------ receipts

/**
 * Who may see an order.
 *
 * There are no customer accounts, so access rests on two things:
 *
 * 1. The browser that placed the order gets a signed cookie listing its order
 *    numbers. The signature is the point: a plain cookie is
 *    attacker-controlled, so anyone could type someone else's number into it
 *    and read a stranger's name, address and phone number.
 * 2. A shopper who cleared cookies or changed device proves it instead, at
 *    /order/lookup, with the order number AND the email or phone on the order.
 *    Getting both right grants the same cookie.
 * 3. Since the member portal, a third route: an order that carries a
 *    `customerId` is visible to that member wherever they sign in. That is a
 *    stronger proof than either of the above, not a weaker one -- it is only
 *    ever set by one of them. See lib/members.ts.
 *
 * `readReceipts` is exported for the one caller outside this file: signing up
 * attaches the orders this browser already holds receipts for, because the
 * cookie is the shop's own proof that this browser placed them.
 *
 * The second route is why lib/rate-limit.ts exists. On its own, "give me the
 * number and we'll show you the order" is an enumeration hole, and "give me
 * the number and a contact" is a guessing oracle -- unless guessing is slow.
 * Eight attempts per ten minutes per address makes it useless, and the form
 * never says which half was wrong.
 */
export async function readReceipts(): Promise<string[]> {
  const token = (await cookies()).get(RECEIPT_COOKIE_NAME)?.value;
  if (!token) return [];

  try {
    const { payload } = await jwtVerify(token, signingKey(), {
      algorithms: [SIGNING_ALGORITHM],
    });
    const orders = payload.orders;
    if (!Array.isArray(orders)) return [];
    return orders.filter((value): value is string => typeof value === "string");
  } catch {
    // Tampered with, expired or signed with a rotated secret: no access.
    return [];
  }
}

/**
 * Adds an order to this browser's receipt cookie.
 *
 * Server Actions only: it sets a cookie, which HTTP cannot do once a response
 * has started streaming.
 */
async function grantReceiptAccess(number: string): Promise<void> {
  const existing = await readReceipts();
  const orders = [number, ...existing.filter((value) => value !== number)].slice(
    0,
    RECEIPT_LIMIT,
  );

  const token = await new SignJWT({ orders })
    .setProtectedHeader({ alg: SIGNING_ALGORITHM })
    .setIssuedAt()
    .setExpirationTime(`${RECEIPT_MAX_AGE_SECONDS}s`)
    .sign(signingKey());

  const store = await cookies();
  store.set(RECEIPT_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: RECEIPT_MAX_AGE_SECONDS,
  });
}

// -------------------------------------------------------------------- placing

export type PlacedOrder = {
  ok: true;
  number: string;
  /** Products whose stock just moved, so the caller can invalidate their tags. */
  slugs: string[];
};
export type PlaceFailure = { ok: false; message: string };

/** Thrown inside the transaction so the whole thing rolls back together. */
class CheckoutError extends Error {}

/**
 * The prices the shopper was shown, carried by the checkout form.
 *
 * The form carries them so that the order can only be placed for the basket
 * that was on screen: if an admin repriced something, or another tab changed
 * the cart, the numbers will not match and the order is refused rather than
 * placed at a figure nobody agreed to. It is a confirmation, not an input --
 * every number written to the order still comes from the database, so a
 * tampered quote cannot lower a price, only fail to match one.
 *
 * `lines` is the per-line fingerprint `lineId:variantId:qty:unitPriceMinor`,
 * joined with "|". Totals alone would miss a swap that happens to add up the
 * same -- and so would the variant alone, now that a line is a print job: the
 * same shirt at the same quantity with different artwork is a different
 * order. The line id is what tells them apart, because a line's artwork is
 * fixed when the line is created.
 */
export type OrderQuote = {
  subtotalMinor: number;
  shippingMinor: number;
  totalMinor: number;
  lines: string;
};

/** The quote a basket is worth right now. Rendered into the form, and re-run
 *  at submit time to compare. */
export function quoteFor(
  cart: {
    lines: { id: string; variantId: string; qty: number; unitPriceMinor: number }[];
    subtotalMinor: number;
  },
  shippingMinor: number,
): OrderQuote {
  return {
    subtotalMinor: cart.subtotalMinor,
    shippingMinor,
    totalMinor: cart.subtotalMinor + shippingMinor,
    lines: cart.lines
      .map(
        (line) =>
          `${line.id}:${line.variantId}:${line.qty}:${line.unitPriceMinor}`,
      )
      .join("|"),
  };
}

/** What one checkout line needs to claim its stock. */
type ClaimLine = {
  variantId: string;
  qty: number;
  productName: string;
};

/** The locked variant row, as MySQL hands it back. */
type LockedVariant = {
  id: string;
  stock: number;
  isActive: number;
  trackInventory: number;
  maxPerOrder: number;
  minOrderQty: number;
};

/**
 * Takes the stock for an order, or refuses the order.
 *
 * Two steps, and the order matters:
 *
 * 1. Every variant in the basket is read `FOR UPDATE`, in one statement,
 *    ordered by id. That locks each row for the rest of the transaction, so no
 *    other checkout can read or change them until this one commits or rolls
 *    back. Sorting by id gives every checkout the same lock order, which is
 *    what stops two overlapping orders deadlocking each other.
 * 2. With the rows held, each line is checked against what is actually there
 *    -- active, in stock, within the product's own per-order ceiling -- and
 *    the shopper is told exactly which item and how many, by name. A check
 *    like this is only safe because of step 1: reading stock and then writing
 *    it on an unlocked row is the classic oversell.
 *
 * The decrement still carries `stock >= qty` in its WHERE clause. With the row
 * locked it cannot legitimately fail, which is the point: if it ever does, the
 * lock assumption is wrong and the transaction aborts rather than quietly
 * writing a negative stock.
 *
 * A product with `trackInventory` off has nothing to claim and nothing to run
 * out of, so it skips both the stock check and the decrement. Its variants'
 * stock numbers stay exactly as the admin left them.
 *
 * The product's minimum run is re-checked here as well, on the locked row, for
 * the reason the ceiling is: the cart said the line was fine a moment ago, and
 * a moment is long enough for an admin to change the product.
 *
 * Two lines may now share a variant (the same shirt with two different
 * prints), so what the first line takes is taken off the locked figure before
 * the second is checked -- otherwise the second would be measured against
 * stock that is already spoken for and fail at the decrement with nothing
 * useful to say.
 */
async function claimStock(
  tx: Prisma.TransactionClient,
  lines: ClaimLine[],
  limits: OrderLimits,
): Promise<void> {
  const ids = [...new Set(lines.map((line) => line.variantId))].sort();

  const locked = await tx.$queryRaw<LockedVariant[]>(Prisma.sql`
    SELECT v.id, v.stock, v.isActive, p.trackInventory, p.maxPerOrder,
           p.minOrderQty
      FROM ProductVariant v
      JOIN Product p ON p.id = v.productId
     WHERE v.id IN (${Prisma.join(ids)})
     ORDER BY v.id
       FOR UPDATE
  `);

  const byId = new Map(locked.map((row) => [row.id, row]));

  for (const line of lines) {
    const row = byId.get(line.variantId);
    if (!row || Number(row.isActive) !== 1) {
      throw new CheckoutError(
        `${line.productName} is no longer on sale. Remove it from your cart and try again.`,
      );
    }

    const rule = {
      trackInventory: Number(row.trackInventory) === 1,
      maxPerOrder: Number(row.maxPerOrder),
      stock: Number(row.stock),
    };

    if (rule.trackInventory && rule.stock < line.qty) {
      throw new CheckoutError(
        rule.stock === 0
          ? `${line.productName} sold out while you were checking out. Nothing has been ordered -- please adjust your cart and try again.`
          : `${line.productName}: only ${rule.stock} left, and your cart asks for ${line.qty}. Lower the quantity and try again.`,
      );
    }

    const ceiling = lineCeiling(rule, limits);
    if (line.qty > ceiling) {
      throw new CheckoutError(
        `${line.productName} is limited to ${ceiling} per order. Lower the quantity and try again.`,
      );
    }

    const floor = lineFloor(Number(row.minOrderQty));
    if (line.qty < floor) {
      throw new CheckoutError(
        `${line.productName} has a minimum order of ${floor}, and your cart asks for ${line.qty}. Raise the quantity and try again.`,
      );
    }

    if (!rule.trackInventory) continue;

    const claimed = await tx.productVariant.updateMany({
      where: { id: line.variantId, stock: { gte: line.qty } },
      data: { stock: { decrement: line.qty } },
    });
    if (claimed.count !== 1) {
      throw new CheckoutError(
        `${line.productName} could not be reserved. Nothing has been ordered -- please try again.`,
      );
    }
    row.stock = rule.stock - line.qty;
  }
}

/**
 * Places the order.
 *
 * `customerId` is passed in rather than read here, because reading it would
 * mean importing lib/members.ts, which imports this file. The checkout action
 * knows who is signed in and says so; a guest checkout passes null, which is
 * the common case and always will be.
 */
export async function placeOrder(
  input: CheckoutInput,
  quoted: OrderQuote,
  customerId: string | null = null,
): Promise<PlacedOrder | PlaceFailure> {
  const cartId = await findCartId();
  if (!cartId) {
    return { ok: false, message: "Your cart has expired. Please add items again." };
  }

  // The basket is re-derived from the cookie, and the totals from the database.
  // The form's copy of the prices is only ever compared, never trusted.
  const cart = await getCart();
  if (cart.lines.length === 0) {
    return { ok: false, message: "Your cart is empty." };
  }
  if (cart.hasIssues) {
    return {
      ok: false,
      message:
        "Some items changed while you were shopping. Check your cart and try again.",
    };
  }

  const settings = await getSettings();
  const subtotalMinor = cart.subtotalMinor;
  const shippingMinor = shippingMinorFor(subtotalMinor, settings);
  const totalMinor = subtotalMinor + shippingMinor;

  // The order limits, re-checked against the real total rather than the cart
  // page's subtotal. A form replayed after the basket grew in another tab
  // arrives here, and this is the check that stops it.
  const overLimit = orderLimitMessage(
    { totalQty: cart.totalQty, totalMinor },
    cart.limits,
  );
  if (overLimit) return { ok: false, message: overLimit };

  // Does the form's quote still describe this basket?
  const live = quoteFor(cart, shippingMinor);
  if (live.lines !== quoted.lines) {
    return {
      ok: false,
      message:
        "Your cart changed since this page was opened, so nothing was ordered. The summary below is up to date -- check it and place the order again.",
    };
  }
  if (
    live.subtotalMinor !== quoted.subtotalMinor ||
    live.shippingMinor !== quoted.shippingMinor ||
    live.totalMinor !== quoted.totalMinor
  ) {
    return {
      ok: false,
      message:
        "The price changed while you were filling this in, so nothing was ordered. The summary below shows what it costs now.",
    };
  }

  const productIds = [
    ...new Set(
      (
        await prisma.productVariant.findMany({
          where: { id: { in: cart.lines.map((line) => line.variantId) } },
          select: { productId: true },
        })
      ).map((row) => row.productId),
    ),
  ];

  // A duplicate order number is a one-in-many-millions collision, not an error
  // worth showing anybody, so the whole transaction is simply retried.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const number = orderNumber(new Date());

    try {
      await prisma.$transaction(async (tx) => {
        await claimStock(tx, cart.lines, cart.limits);

        // Emptying the cart is part of the same transaction: a cart that
        // survived a successful order would be ordered twice.
        //
        // It happens BEFORE the order is written, and it counts. The lines
        // were read before this transaction began, so by now they may not be
        // what is in the cart: the same form submitted twice, a line removed
        // in another tab, a housekeeping sweep. claimStock's lock makes two
        // checkouts of one basket take turns, and the one that goes second
        // finds fewer rows to delete than it read -- so it stops here instead
        // of placing the same order again, or pointing an order at artwork
        // that went with the cart.
        const emptied = await tx.cartItem.deleteMany({ where: { cartId } });
        if (emptied.count !== cart.lines.length) {
          throw new CheckoutError(
            "Your cart changed while this order was being placed, so this attempt ordered nothing. Check your cart and try again.",
          );
        }

        await tx.order.create({
          data: {
            number,
            customerId,
            customerName: input.customerName,
            email: input.email,
            phone: input.phone,
            address1: input.address1,
            address2: input.address2 === "" ? null : input.address2,
            city: input.city,
            state: input.state,
            postalCode: input.postalCode,
            country: input.country,
            notes: input.notes === "" ? null : input.notes,
            subtotalMinor,
            shippingMinor,
            discountMinor: 0,
            totalMinor,
            paymentMethod: "COD",
            items: {
              // Snapshots, not references: editing or deleting a product later
              // must not rewrite what someone was charged.
              create: cart.lines.map((line) => ({
                variantId: line.variantId,
                productName: line.productName,
                variantLabel: line.variantLabel,
                sku: line.sku,
                unitPriceMinor: line.unitPriceMinor,
                // Snapshotted for the same reason as the price: a cost edited
                // next month must not restate this order's margin.
                unitCostMinor: line.costMinor,
                qty: line.qty,
                lineTotalMinor: line.unitPriceMinor * line.qty,
                imagePath: line.imagePath,
                mockup: line.mockup,
                notes: line.notes,
                // The job itself, snapshotted like the price: which side,
                // where on it and the rectangle as they were when it was
                // ordered, so moving a print area next month cannot redraw
                // this order. `artworkId` is the one live reference -- it
                // leads the print room to the original file, and deleting the
                // cart rows above leaves that row and its files alone.
                prints: {
                  create: line.prints.map((print, position) => ({
                    artworkId: print.artworkId,
                    side: print.side,
                    sideLabel: print.sideLabel,
                    placement: print.placement,
                    x: print.x,
                    y: print.y,
                    w: print.w,
                    h: print.h,
                    previewPath: print.previewPath,
                    position,
                  })),
                },
              })),
            },
            events: {
              create: {
                type: "PLACED",
                message: `Order placed by ${input.customerName}. Cash on delivery.`,
              },
            },
          },
        });

        // Stock moved, so the denormalised rollup the listings read must follow
        // it inside the same transaction.
        for (const productId of productIds) {
          await syncProductRollup(tx, productId);
        }
      });

      await grantReceiptAccess(number);

      // The confirmation goes out after the response, not before it: the
      // order is already saved, and a shopper should not be left watching a
      // spinner because somebody's SMTP server is slow to answer. It records
      // its own outcome on the order's history -- see lib/order-mail.ts.
      after(() => sendOrderPlacedMail(number));

      return {
        ok: true,
        number,
        slugs: [...new Set(cart.lines.map((line) => line.productSlug))],
      };
    } catch (error) {
      if (error instanceof CheckoutError) {
        return { ok: false, message: error.message };
      }
      const isDuplicateNumber =
        (error as { code?: string } | null)?.code === "P2002";
      if (!isDuplicateNumber) throw error;
    }
  }

  return {
    ok: false,
    message: "Could not place the order just now. Please try again.",
  };
}

// -------------------------------------------------------------------- reading

/**
 * The three tracking fields, shared by every screen that shows them: the
 * receipt, the member portal and the shipping email. Any of them may be
 * missing -- plenty of couriers give a number and no website.
 */
export type OrderTracking = {
  carrier: string | null;
  number: string | null;
  url: string | null;
};

/** True when there is anything at all to tell the customer. */
export function hasTracking(tracking: OrderTracking): boolean {
  return Boolean(tracking.carrier ?? tracking.number ?? tracking.url);
}

export type OrderReceipt = {
  number: string;
  placedAt: Date;
  status: string;
  paymentStatus: string;
  paymentMethod: string;
  tracking: OrderTracking;
  customerName: string;
  email: string;
  phone: string;
  address: string[];
  notes: string | null;
  subtotalMinor: number;
  shippingMinor: number;
  totalMinor: number;
  items: {
    id: string;
    productName: string;
    variantLabel: string;
    sku: string;
    unitPriceMinor: number;
    qty: number;
    lineTotalMinor: number;
    imagePath: string | null;
    /** Key of MOCKUPS the line was drawn on when ordered; null if not printed. */
    mockup: string | null;
    /** The shopper's note to the print room about this line. */
    notes: string | null;
    /** What is printed where, in side order. Empty for a line sold as it is. */
    prints: {
      side: string;
      sideLabel: string;
      placement: string;
      x: number;
      y: number;
      w: number;
      h: number;
      previewPath: string;
    }[];
  }[];
};

/**
 * An order, if this browser is allowed to see it.
 *
 * Returns null both for "no such order" and for "not yours", so the page
 * cannot be used to find out which order numbers exist.
 */
export async function getOrderReceipt(
  number: string,
): Promise<OrderReceipt | null> {
  await connection();

  const allowed = await readReceipts();
  if (!allowed.includes(number)) return null;

  const order = await prisma.order.findUnique({
    where: { number },
    select: {
      number: true,
      placedAt: true,
      status: true,
      paymentStatus: true,
      paymentMethod: true,
      trackingCarrier: true,
      trackingNumber: true,
      trackingUrl: true,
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
      subtotalMinor: true,
      shippingMinor: true,
      totalMinor: true,
      items: {
        // The id settles two jobs on the same product, so the receipt lists
        // them in the same order every time it is opened.
        orderBy: [{ productName: "asc" }, { id: "asc" }],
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
          prints: {
            orderBy: { position: "asc" },
            select: {
              side: true,
              sideLabel: true,
              placement: true,
              x: true,
              y: true,
              w: true,
              h: true,
              previewPath: true,
            },
          },
        },
      },
    },
  });

  if (!order) return null;

  return {
    number: order.number,
    placedAt: order.placedAt,
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    tracking: {
      carrier: order.trackingCarrier,
      number: order.trackingNumber,
      url: order.trackingUrl,
    },
    customerName: order.customerName,
    email: order.email,
    phone: order.phone,
    address: [
      order.address1,
      order.address2,
      `${order.city}, ${order.state} ${order.postalCode}`,
      order.country,
    ].filter((line): line is string => Boolean(line)),
    notes: order.notes,
    subtotalMinor: order.subtotalMinor,
    shippingMinor: order.shippingMinor,
    totalMinor: order.totalMinor,
    items: order.items,
  };
}

// -------------------------------------------------------------- looking it up

/** Eight tries per ten minutes per address: see lib/rate-limit.ts. */
const LOOKUP_LIMIT = 8;
const LOOKUP_WINDOW_MS = 10 * 60 * 1000;

/**
 * Deliberately the same for "no such order", "wrong contact" and a malformed
 * number. Anything more specific would confirm which order numbers exist.
 */
const LOOKUP_REFUSED =
  "We could not match that order number with that email or phone number. Check both and try again.";

export type LookupResult =
  | { ok: true; number: string }
  | { ok: false; message: string };

/** Digits only, so "+1 555 0199" and "15550199" are the same phone number. */
function digitsOf(value: string): string {
  return value.replace(/\D+/g, "");
}

/**
 * Grants this browser access to an order it can prove it placed.
 *
 * Needs the order number AND the email or phone that is on the order. Both
 * halves are required because the number alone travels in emails, chat logs
 * and screenshots, and the point of the receipt page is that it holds an
 * address and a phone number.
 */
export async function lookupOrderReceipt(
  numberInput: string,
  contactInput: string,
): Promise<LookupResult> {
  const number = numberInput.trim().toUpperCase();
  const contact = contactInput.trim();

  // Shape first, so a malformed number can neither spend an allowance nor
  // become a limiter key. It used to be the other way round: a nonsense number
  // swept the limiter's map, inserted a ten-minute entry under whatever the
  // caller sent, and returned -- all before this test refused it.
  if (!/^ORD-\d{6}-[A-Z0-9]{6}$/.test(number) || contact.length < 3) {
    return { ok: false, message: LOOKUP_REFUSED };
  }

  // The order number is the dimension that bounds guessing: it is the thing
  // being guessed, it was just validated above, and no claimed address can
  // rename it. The caller key is a wider extra bound, and only when a trusted
  // proxy actually attributed the request. Both are checked before the
  // database is touched, so a flood of well-formed guesses costs a map lookup
  // rather than a query.
  const caller = await clientKey("order-lookup");
  const refused = firstRefusal([
    { key: `order-lookup:n:${number}`, limit: LOOKUP_LIMIT, windowMs: LOOKUP_WINDOW_MS },
    { key: caller, limit: LOOKUP_LIMIT * 8, windowMs: LOOKUP_WINDOW_MS },
  ]);
  if (refused) {
    const minutes = Math.max(1, Math.ceil(refused.retryAfterSeconds / 60));
    return {
      ok: false,
      message: `Too many attempts. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again, or email us and we will look it up.`,
    };
  }

  const order = await prisma.order.findUnique({
    where: { number },
    select: { number: true, email: true, phone: true },
  });
  if (!order) return { ok: false, message: LOOKUP_REFUSED };

  const typedDigits = digitsOf(contact);
  const matches =
    order.email.toLowerCase() === contact.toLowerCase() ||
    // A short string of digits would match far too easily to count as proof.
    (typedDigits.length >= 7 && digitsOf(order.phone) === typedDigits);

  if (!matches) return { ok: false, message: LOOKUP_REFUSED };

  // Proved. The attempts counted against this order number were not this
  // customer's problem, so the window is forgotten -- otherwise a stranger
  // guessing at a known number could keep its real owner out of their own
  // receipt for ten minutes at a time.
  resetRateLimit(`order-lookup:n:${order.number}`);

  await grantReceiptAccess(order.number);
  return { ok: true, number: order.number };
}
