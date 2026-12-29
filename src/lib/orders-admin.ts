import "server-only";
import { after } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./prisma";
import { sendOrderCancelledMail, sendOrderShippedMail } from "./order-mail";
import { jobSummary } from "./print-jobs";
import { syncProductRollup } from "./rollup";
import type { CurrentAdmin } from "./auth";
import type { OrderTrackingInput } from "./validation";

/**
 * The merchant's side of an order: reading the queue, moving an order along,
 * taking the cash, and cancelling.
 *
 * Why this is a library and not three screens' worth of inline queries: the
 * rules about which move is legal, what timestamp it stamps, and what has to
 * be put back on cancellation are the whole feature. A Server Action that
 * writes `status` directly would eventually skip one of them.
 *
 * Nothing here checks who is calling -- the actions do that, and pass the
 * admin in, which is also how every change ends up attributed in the order's
 * history.
 */

export type OrderStatus =
  | "PENDING"
  | "CONFIRMED"
  | "PACKED"
  | "SHIPPED"
  | "DELIVERED"
  | "CANCELLED";

export type PaymentStatus = "UNPAID" | "PAID" | "REFUNDED";

/**
 * Where an order may go from where it is.
 *
 * Forward one step at a time, or out to CANCELLED. Both end states are
 * terminal: a delivered order that comes back is a refund, not a reversal of
 * the delivery, and an order cancelled by mistake is placed again rather than
 * un-cancelled -- which keeps the stock arithmetic honest, because cancelling
 * already put the stock back.
 */
export const NEXT_STATUSES: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["PACKED", "CANCELLED"],
  PACKED: ["SHIPPED", "CANCELLED"],
  SHIPPED: ["DELIVERED", "CANCELLED"],
  DELIVERED: [],
  CANCELLED: [],
};

/** What an admin sees on the button, and what the customer reads after. */
export const STATUS_ACTION_LABEL: Record<OrderStatus, string> = {
  PENDING: "Reopen",
  CONFIRMED: "Confirm",
  PACKED: "Mark packed",
  SHIPPED: "Mark shipped",
  DELIVERED: "Mark delivered",
  CANCELLED: "Cancel order",
};

export function isOrderStatus(value: string): value is OrderStatus {
  return value in NEXT_STATUSES;
}

// -------------------------------------------------------------------- reading

export type AdminOrderRow = {
  id: string;
  number: string;
  placedAt: Date;
  customerName: string;
  email: string;
  phone: string;
  city: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  totalMinor: number;
  itemCount: number;
};

export type AdminOrderQuery = {
  q?: string;
  status?: OrderStatus;
  payment?: PaymentStatus;
  page?: number;
  pageSize?: number;
};

export type AdminOrderPage = {
  rows: AdminOrderRow[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
};

/**
 * The filter, shared by the screen and the CSV export so that "export" always
 * means "what I am looking at". Search covers the number, the name, the email
 * and the phone, because those are the four things a customer says on the
 * telephone.
 */
function orderWhere(query: AdminOrderQuery) {
  const q = query.q?.trim();
  return {
    ...(query.status ? { status: query.status } : {}),
    ...(query.payment ? { paymentStatus: query.payment } : {}),
    ...(q
      ? {
          OR: [
            { number: { contains: q } },
            { customerName: { contains: q } },
            { email: { contains: q } },
            { phone: { contains: q } },
            // An imported order's WooCommerce number lives on its event, and
            // that number is what is printed on the customer's old
            // confirmation email -- so it is what they will read out.
            { events: { some: { type: "imported", message: { contains: q } } } },
          ],
        }
      : {}),
  };
}

/**
 * The order queue.
 *
 * Uncached, like every other admin read: an order list that lagged behind the
 * courier would be worse than useless.
 */
export async function listOrdersForAdmin(
  query: AdminOrderQuery,
): Promise<AdminOrderPage> {
  const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 100);
  const where = orderWhere(query);

  const total = await prisma.order.count({ where });
  const pageCount = Math.max(Math.ceil(total / pageSize), 1);
  const page = Math.min(Math.max(query.page ?? 1, 1), pageCount);

  const rows = await prisma.order.findMany({
    where,
    orderBy: { placedAt: "desc" },
    skip: (page - 1) * pageSize,
    take: pageSize,
    select: {
      id: true,
      number: true,
      placedAt: true,
      customerName: true,
      email: true,
      phone: true,
      city: true,
      status: true,
      paymentStatus: true,
      totalMinor: true,
      items: { select: { qty: true } },
    },
  });

  return {
    rows: rows.map((row) => ({
      id: row.id,
      number: row.number,
      placedAt: row.placedAt,
      customerName: row.customerName,
      email: row.email,
      phone: row.phone,
      city: row.city,
      status: row.status,
      paymentStatus: row.paymentStatus,
      totalMinor: row.totalMinor,
      itemCount: row.items.reduce((sum, item) => sum + item.qty, 0),
    })),
    total,
    page,
    pageCount,
    pageSize,
  };
}

/** How many orders sit in each status, for the filter row's counts. */
export async function countOrdersByStatus(): Promise<
  Record<OrderStatus, number> & { all: number }
> {
  const grouped = await prisma.order.groupBy({
    by: ["status"],
    _count: { _all: true },
  });

  const counts = {
    PENDING: 0,
    CONFIRMED: 0,
    PACKED: 0,
    SHIPPED: 0,
    DELIVERED: 0,
    CANCELLED: 0,
    all: 0,
  };

  for (const row of grouped) {
    counts[row.status] = row._count._all;
    counts.all += row._count._all;
  }
  return counts;
}

/**
 * A ceiling on an export, so one click cannot try to stream the whole order
 * history through a Server Component's memory. 5,000 rows is about 1 MB of
 * CSV, and anybody who needs more than that wants a database dump, not a
 * download button.
 */
export const ORDER_EXPORT_LIMIT = 5_000;

export type AdminOrderExportRow = {
  number: string;
  placedAt: Date;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: string;
  customerName: string;
  email: string;
  phone: string;
  address1: string;
  address2: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  notes: string | null;
  itemCount: number;
  /** One cell a packer can read: "2 x TEE-BLK-M (Cotton tee / Black, M)". */
  items: string;
  /**
   * What each customised line is printed with, in the same order as `items`:
   * "10 x TEE-NVY-L: Front, left chest. Note: gold ink". Empty when no line
   * has artwork or a note.
   */
  customisation: string;
  subtotalMinor: number;
  shippingMinor: number;
  discountMinor: number;
  totalMinor: number;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  paidAt: Date | null;
  cancelledAt: Date | null;
};

/**
 * The same orders the queue is showing, every page of them, for the CSV.
 *
 * Oldest first, which is the opposite of the screen: a spreadsheet is read top
 * down as a day's work, and the oldest unconfirmed order is the one that has
 * been waiting longest.
 */
export async function listOrdersForExport(
  query: AdminOrderQuery,
): Promise<AdminOrderExportRow[]> {
  const rows = await prisma.order.findMany({
    where: orderWhere(query),
    orderBy: { placedAt: "asc" },
    take: ORDER_EXPORT_LIMIT,
    select: {
      number: true,
      placedAt: true,
      status: true,
      paymentStatus: true,
      paymentMethod: true,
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
      discountMinor: true,
      totalMinor: true,
      shippedAt: true,
      deliveredAt: true,
      paidAt: true,
      cancelledAt: true,
      items: {
        orderBy: { productName: "asc" },
        select: {
          qty: true,
          sku: true,
          productName: true,
          variantLabel: true,
          notes: true,
          prints: {
            orderBy: { position: "asc" },
            select: { sideLabel: true, placement: true },
          },
        },
      },
    },
  });

  return rows.map(({ items, ...order }) => ({
    ...order,
    itemCount: items.reduce((sum, item) => sum + item.qty, 0),
    // Quantity and SKU lead each entry because two lines of the same shirt
    // with different artwork are two jobs, and the SKU alone cannot say which.
    customisation: items
      .map((item) => ({ item, job: jobSummary(item.prints, item.notes) }))
      .filter(({ job }) => job !== "")
      .map(({ item, job }) => `${item.qty} x ${item.sku}: ${job}`)
      .join(" | "),
    items: items
      .map(
        (item) =>
          `${item.qty} x ${item.sku} (${item.productName}` +
          `${item.variantLabel === "Default" ? "" : ` / ${item.variantLabel}`})`,
      )
      .join("; "),
  }));
}

export type AdminOrderDetail = {
  id: string;
  number: string;
  placedAt: Date;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: string;
  trackingCarrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  /** Set when this order belongs to a member account. */
  customerId: string | null;
  customerName: string;
  email: string;
  phone: string;
  address: string[];
  notes: string | null;
  subtotalMinor: number;
  shippingMinor: number;
  discountMinor: number;
  totalMinor: number;
  paidAt: Date | null;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  items: {
    id: string;
    productName: string;
    variantLabel: string;
    sku: string;
    unitPriceMinor: number;
    qty: number;
    lineTotalMinor: number;
    imagePath: string | null;
    /** Null once the variant has been deleted: the snapshot still stands. */
    variantId: string | null;
    /** The mockup the product had when it was ordered; null for a plain line. */
    mockup: string | null;
    /** What the shopper asked the print room for on this line. */
    notes: string | null;
    /** What is printed where, as it was chosen: copies, not PrintArea rows. */
    prints: {
      id: string;
      side: string;
      sideLabel: string;
      placement: string;
      x: number;
      y: number;
      w: number;
      h: number;
      previewPath: string;
      /** Null once the artwork row has been cleared: nothing left to download. */
      artwork: { originalName: string; width: number; height: number } | null;
    }[];
  }[];
  events: {
    id: string;
    type: string;
    message: string;
    createdAt: Date;
  }[];
};

/**
 * Shared by the single order and a batch of them, so a packing slip printed
 * from the queue cannot differ from the same slip printed from the order.
 */
const ORDER_DETAIL_SELECT = {
  id: true,
  number: true,
  placedAt: true,
  status: true,
  paymentStatus: true,
  paymentMethod: true,
  trackingCarrier: true,
  trackingNumber: true,
  trackingUrl: true,
  customerId: true,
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
  discountMinor: true,
  totalMinor: true,
  paidAt: true,
  shippedAt: true,
  deliveredAt: true,
  cancelledAt: true,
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
      variantId: true,
      mockup: true,
      notes: true,
      prints: {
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
          artwork: {
            select: { originalName: true, width: true, height: true },
          },
        },
      },
    },
  },
  events: {
    orderBy: { createdAt: "asc" },
    select: { id: true, type: true, message: true, createdAt: true },
  },
} satisfies Prisma.OrderSelect;

type OrderDetailRow = Prisma.OrderGetPayload<{
  select: typeof ORDER_DETAIL_SELECT;
}>;

/** The address as the lines you would write on a parcel, blanks dropped. */
function withAddress(order: OrderDetailRow): AdminOrderDetail {
  return {
    ...order,
    address: [
      order.address1,
      order.address2,
      `${order.city}, ${order.state} ${order.postalCode}`,
      order.country,
    ].filter((line): line is string => Boolean(line)),
  };
}

export async function getOrderForAdmin(
  number: string,
): Promise<AdminOrderDetail | null> {
  const order = await prisma.order.findUnique({
    where: { number },
    select: ORDER_DETAIL_SELECT,
  });
  return order ? withAddress(order) : null;
}

/**
 * Several orders at once, for a batch of packing slips. One query rather than
 * one per slip, and in the order the caller asked for them, because the
 * printed stack has to match the list the packer ticked.
 */
export async function getOrdersForAdmin(
  numbers: string[],
): Promise<AdminOrderDetail[]> {
  if (numbers.length === 0) return [];

  const rows = await prisma.order.findMany({
    where: { number: { in: numbers } },
    select: ORDER_DETAIL_SELECT,
  });

  const byNumber = new Map(rows.map((row) => [row.number, withAddress(row)]));
  return numbers
    .map((number) => byNumber.get(number))
    .filter((order): order is AdminOrderDetail => order !== undefined);
}

/**
 * The original file behind one print of one order, for the admin's download.
 *
 * Found through the order number AND the print's id, so a link can only ever
 * name a print that is on the order it claims to be from. What comes back is
 * the Artwork row's own stored name -- the caller never builds a path from
 * anything in a URL. Null when there is no such print, or its artwork has
 * since been cleared.
 */
export async function getOrderPrintOriginal(number: string, printId: string) {
  const print = await prisma.orderItemPrint.findFirst({
    where: { id: printId, orderItem: { order: { number } } },
    select: {
      sideLabel: true,
      placement: true,
      artwork: {
        select: { originalPath: true, originalName: true, mime: true },
      },
    },
  });

  if (!print?.artwork) return null;
  return {
    sideLabel: print.sideLabel,
    placement: print.placement,
    ...print.artwork,
  };
}

// ------------------------------------------------------------------- writing

export type AdminResult =
  | { ok: true; message: string; slugs?: string[] }
  | { ok: false; message: string };

/**
 * Moves an order one step, and stamps whatever that step implies.
 *
 * The current status is read and compared inside the transaction, so two
 * admins clicking "Mark shipped" at the same moment cannot both write an event
 * -- the second finds the order already shipped and is told so.
 *
 * Delivering a cash order collects the cash: that is what delivery means for
 * COD, and leaving it UNPAID would make the takings column fiction. It is
 * recorded as its own event so the history says who did it and when.
 */
export async function advanceOrderStatus(
  number: string,
  next: OrderStatus,
  actor: CurrentAdmin,
): Promise<AdminResult> {
  if (next === "CANCELLED") return cancelOrder(number, actor);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { number },
        select: {
          id: true,
          status: true,
          paymentStatus: true,
          paymentMethod: true,
        },
      });
      if (!order) return { ok: false as const, message: "No such order." };

      if (!NEXT_STATUSES[order.status].includes(next)) {
        return {
          ok: false as const,
          message: `An order that is ${order.status.toLowerCase()} cannot be marked ${next.toLowerCase()}.`,
        };
      }

      const collects =
        next === "DELIVERED" &&
        order.paymentMethod === "COD" &&
        order.paymentStatus === "UNPAID";

      await tx.order.update({
        where: { id: order.id },
        data: {
          status: next,
          ...(next === "SHIPPED" ? { shippedAt: new Date() } : {}),
          ...(next === "DELIVERED" ? { deliveredAt: new Date() } : {}),
          ...(collects ? { paymentStatus: "PAID", paidAt: new Date() } : {}),
        },
      });

      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          type: "STATUS",
          message: `${order.status} to ${next} by ${actor.name}.`,
          actorId: actor.id,
        },
      });

      if (collects) {
        await tx.orderEvent.create({
          data: {
            orderId: order.id,
            type: "PAYMENT",
            message: `Cash collected on delivery, recorded by ${actor.name}.`,
            actorId: actor.id,
          },
        });
      }

      return {
        ok: true as const,
        message: collects
          ? `Order ${number} is delivered and marked paid.`
          : `Order ${number} is now ${next.toLowerCase()}.`,
      };
    });

    // Only shipping is worth an email. Confirmed and packed are the shop's
    // own bookkeeping, and a customer who gets a message for each of them
    // learns to ignore all of them -- including the one that says the parcel
    // is on its way. Scheduled after the response so a slow mail server
    // cannot make "Mark shipped" look broken.
    if (result.ok && next === "SHIPPED") {
      after(() => sendOrderShippedMail(number));
    }

    return result;
  } catch {
    return { ok: false, message: "That change could not be saved." };
  }
}

/**
 * How many orders one bulk move, or one batch of slips, may touch.
 *
 * A packing run is a trolley's worth of parcels, not a database migration.
 * The ceiling keeps a stray URL or a "select all" on a 2,000-row filter from
 * turning into two thousand transactions, or two thousand sheets of paper.
 */
export const BULK_ORDER_LIMIT = 100;
export const SLIP_BATCH_LIMIT = 50;

export type BulkResult = {
  moved: string[];
  skipped: { number: string; reason: string }[];
};

/**
 * Moves several orders one step, and reports honestly on the ones it could
 * not move.
 *
 * Sequential, and each order is its own transaction, because they are
 * independent: one order that has already been shipped must not stop the
 * other nine being packed. The caller gets both lists and tells the admin
 * what actually happened -- a bulk action that says "done" while silently
 * dropping half the selection is worse than no bulk action.
 *
 * CANCELLED is refused here, not just left out of the UI. Cancelling restocks
 * and is the one move that cannot be undone from inside the admin, so it stays
 * a decision made one order at a time, with the order in front of you.
 */
export async function advanceOrdersInBulk(
  numbers: string[],
  next: OrderStatus,
  actor: CurrentAdmin,
): Promise<BulkResult> {
  if (next === "CANCELLED") {
    return {
      moved: [],
      skipped: numbers.map((number) => ({
        number,
        reason: "cancelling is done one order at a time",
      })),
    };
  }

  const result: BulkResult = { moved: [], skipped: [] };

  for (const number of numbers.slice(0, BULK_ORDER_LIMIT)) {
    const outcome = await advanceOrderStatus(number, next, actor);
    if (outcome.ok) {
      result.moved.push(number);
    } else {
      result.skipped.push({ number, reason: outcome.message });
    }
  }

  return result;
}

/**
 * Cancels an order and puts the stock back.
 *
 * Both halves in one transaction: an order marked cancelled whose stock stayed
 * reserved would quietly shrink the shop's sellable inventory every time
 * somebody changed their mind.
 *
 * Lines whose variant has since been deleted cannot be restocked -- there is
 * nothing to add to -- and lines on a product that does not track inventory
 * never took anything in the first place. Both are skipped, and the event says
 * how many units actually went back.
 */
export async function cancelOrder(
  number: string,
  actor: CurrentAdmin,
): Promise<AdminResult> {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { number },
        select: {
          id: true,
          status: true,
          // An imported order never took stock, so it must not give any back.
          events: {
            where: { type: "imported" },
            select: { id: true },
            take: 1,
          },
          items: {
            select: {
              qty: true,
              productName: true,
              variantId: true,
              variant: {
                select: {
                  id: true,
                  productId: true,
                  product: {
                    select: { slug: true, trackInventory: true },
                  },
                },
              },
            },
          },
        },
      });
      if (!order) return { ok: false as const, message: "No such order." };

      if (!NEXT_STATUSES[order.status].includes("CANCELLED")) {
        return {
          ok: false as const,
          message:
            order.status === "CANCELLED"
              ? "That order is already cancelled."
              : "A delivered order cannot be cancelled. Record a refund instead.",
        };
      }

      let restocked = 0;
      const productIds = new Set<string>();
      const slugs = new Set<string>();

      /**
       * An imported order is history: the goods left the building months ago,
       * under a different shop, and placeOrder never decremented anything for
       * it. Putting units back now would invent inventory that was never
       * reserved -- and the rollup would faithfully publish the invention.
       */
      const wasImported = order.events.length > 0;

      for (const item of order.items) {
        const variant = item.variant;
        if (wasImported || !variant || !variant.product.trackInventory) continue;

        await tx.productVariant.update({
          where: { id: variant.id },
          data: { stock: { increment: item.qty } },
        });
        restocked += item.qty;
        productIds.add(variant.productId);
        slugs.add(variant.product.slug);
      }

      // The listings read totalStock from Product, so the rollup has to follow
      // the restock inside the same transaction.
      for (const productId of productIds) {
        await syncProductRollup(tx, productId);
      }

      await tx.order.update({
        where: { id: order.id },
        data: { status: "CANCELLED", cancelledAt: new Date() },
      });

      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          type: "CANCELLED",
          message: wasImported
            ? `Cancelled by ${actor.name}. No stock was returned: this order was imported, so no units were ever reserved for it.`
            : `Cancelled by ${actor.name}. ${restocked} unit${restocked === 1 ? "" : "s"} returned to stock.`,
          actorId: actor.id,
        },
      });

      return {
        ok: true as const,
        message: wasImported
          ? `Order ${number} is cancelled. No stock went back: it was an imported order, so none was ever taken.`
          : `Order ${number} is cancelled and ${restocked} unit${restocked === 1 ? "" : "s"} went back into stock.`,
        slugs: [...slugs],
      };
    });

    // Somebody is expecting a parcel and a courier asking for cash. They
    // should hear that neither is coming.
    if (result.ok) after(() => sendOrderCancelledMail(number));

    return result;
  } catch {
    return { ok: false, message: "That order could not be cancelled." };
  }
}

/**
 * Records money, separately from delivery.
 *
 * UNPAID to PAID is the courier handing over the cash before the order is
 * marked delivered, which happens. PAID to REFUNDED is the money going back;
 * it does not restock anything, because a refund says nothing about whether
 * the goods came back -- the admin cancels or edits stock for that, and the
 * history shows both decisions.
 *
 * REFUNDED back to PAID is not a fourth kind of money movement. It is the
 * correction for a mis-click, and it exists because "Mark refunded" sits one
 * button away from "Record cash collected": before it was here, pressing the
 * wrong one left the order saying the money had gone back with no route in
 * the UI to say otherwise, and the shop's own takings wrong. The history
 * keeps both entries -- the refund and the correction -- because the point is
 * to be able to see that it happened, not to erase it.
 *
 * `paidAt` is deliberately not re-stamped on the way back: the cash was
 * collected when it was collected, and a correction made on Tuesday should
 * not claim the courier called round again.
 */
export async function setOrderPayment(
  number: string,
  next: PaymentStatus,
  actor: CurrentAdmin,
): Promise<AdminResult> {
  const legal: Record<PaymentStatus, PaymentStatus[]> = {
    UNPAID: ["PAID"],
    PAID: ["REFUNDED"],
    REFUNDED: ["PAID"],
  };

  try {
    return await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { number },
        select: { id: true, paymentStatus: true, paidAt: true },
      });
      if (!order) return { ok: false as const, message: "No such order." };

      const correcting = order.paymentStatus === "REFUNDED" && next === "PAID";

      if (!legal[order.paymentStatus].includes(next)) {
        return {
          ok: false as const,
          message: `Payment is already ${order.paymentStatus.toLowerCase()}.`,
        };
      }

      await tx.order.update({
        where: { id: order.id },
        data: {
          paymentStatus: next,
          // Only the first collection stamps a time; see the note above.
          ...(next === "PAID" && !order.paidAt ? { paidAt: new Date() } : {}),
        },
      });

      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          type: "PAYMENT",
          message: correcting
            ? `Refund withdrawn by ${actor.name}; the money is recorded as collected after all.`
            : next === "PAID"
              ? `Marked paid by ${actor.name}.`
              : `Marked refunded by ${actor.name}.`,
          actorId: actor.id,
        },
      });

      return {
        ok: true as const,
        message: correcting
          ? `The refund on ${number} is withdrawn; it is marked paid again.`
          : next === "PAID"
            ? `Order ${number} is marked paid.`
            : `Order ${number} is marked refunded.`,
      };
    });
  } catch {
    return { ok: false, message: "That change could not be saved." };
  }
}

/**
 * Records what the courier gave us.
 *
 * All three fields are saved together, including when they are blank, so
 * clearing the form is how a number typed into the wrong order is un-said.
 * The event records whether a number is now set rather than quoting it: the
 * history is read aloud over the telephone, and a tracking number read out of
 * a log instead of off the order is how the wrong parcel gets chased.
 *
 * It does not send an email. Tracking is usually typed in at the same moment
 * the order is marked shipped, and that is the message the customer gets --
 * sending a second one for the number would be two emails about one parcel.
 * An admin who adds a number later can see it is in the portal immediately.
 */
export async function setOrderTracking(
  number: string,
  input: OrderTrackingInput,
  actor: CurrentAdmin,
): Promise<AdminResult> {
  const order = await prisma.order.findUnique({
    where: { number },
    select: { id: true, trackingNumber: true },
  });
  if (!order) return { ok: false, message: "No such order." };

  const blank = (value: string) => (value.trim() === "" ? null : value.trim());
  const nextNumber = blank(input.trackingNumber);

  await prisma.order.update({
    where: { id: order.id },
    data: {
      trackingCarrier: blank(input.trackingCarrier),
      trackingNumber: nextNumber,
      trackingUrl: blank(input.trackingUrl),
    },
  });

  const cleared = order.trackingNumber !== null && nextNumber === null;

  await prisma.orderEvent.create({
    data: {
      orderId: order.id,
      type: "TRACKING",
      message: cleared
        ? `Tracking details cleared by ${actor.name}.`
        : `Tracking details ${order.trackingNumber === null ? "added" : "updated"} by ${actor.name}.`,
      actorId: actor.id,
    },
  });

  return {
    ok: true,
    message: cleared
      ? "Tracking details cleared."
      : "Tracking details saved. The customer can see them now.",
  };
}

/** A note on the order's history. Internal: the customer never sees it. */
export async function addOrderNote(
  number: string,
  message: string,
  actor: CurrentAdmin,
): Promise<AdminResult> {
  const order = await prisma.order.findUnique({
    where: { number },
    select: { id: true },
  });
  if (!order) return { ok: false, message: "No such order." };

  await prisma.orderEvent.create({
    data: {
      orderId: order.id,
      type: "NOTE",
      message: `${message} -- ${actor.name}`,
      actorId: actor.id,
    },
  });

  return { ok: true, message: "Note added." };
}
