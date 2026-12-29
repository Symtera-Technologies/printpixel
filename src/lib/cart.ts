import "server-only";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { randomBytes } from "node:crypto";
import { prisma } from "./prisma";
import type { StoreSettings } from "./settings";
import { deleteArtwork, saveArtwork } from "./artwork";
import {
  ARTWORK_MAX_BYTES,
  choosePrints,
  JOB_NOTES_MAX,
  type PrintAreaRef,
} from "./artwork-rules";
import {
  getOrderLimits,
  LIMIT_DEFAULTS,
  lineCeiling,
  lineCeilingReason,
  lineFloor,
  orderLimitMessage,
  settleLineQty,
  type OrderLimits,
} from "./limits";
import { colorFromLabel, getMockup, sideLabel } from "./mockups";
import { breakFor, priceAfter, type PriceBreak } from "./price-breaks";
import { clientKey, firstRefusal } from "./rate-limit";
import { UploadError } from "./uploads";

/**
 * The guest cart.
 *
 * There are no customer accounts, so a cart is identified by an opaque random
 * token in an httpOnly cookie and the rows live in MySQL. The token is the only
 * credential, which is why it is 192 bits of CSPRNG output and why every
 * mutation below is scoped by `cartId` as well as by the row id: without that
 * scope an item id copied from another visitor's page would let one shopper
 * edit someone else's basket.
 *
 * Prices are never copied into CartItem. The cart reads them live from the
 * variant and they are only frozen at order time, so a price an admin changes
 * is never charged from a stale basket.
 *
 * A line is a job, not just a variant. A custom product's line carries its
 * artwork (CartItemPrint: one upload on one print area, at most one per side)
 * and a note to the print room, so two lines of the same navy shirt with
 * different artwork are two jobs and never merge. A line with no artwork is
 * still "that variant, that many" and tops up the way it always did.
 *
 * Nothing here is wrapped in `use cache`. A cart is per-visitor and changes on
 * every click; caching it would at best waste an entry and at worst serve one
 * shopper another's basket. Callers must therefore read it inside <Suspense>,
 * or the route stops being prerenderable.
 *
 * Both read paths open with `await connection()`, which is what stops the
 * prerender before the query runs. Reading a cookie is not enough on its own:
 * the render continues into the database, and the MariaDB pool checks
 * `Date.now()` on the connection it hands out -- an unstable value in a
 * prerender, which Next reports as an error on every storefront route. Every
 * other query in this app sits inside a Cache Function, where that is allowed;
 * the cart is the one that does not, so it has to say so.
 */

export const CART_COOKIE_NAME = "cart_token";
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

/**
 * Why a line cannot be bought as it stands.
 *
 * - `ok`          nothing wrong.
 * - `reduced`     stock fell below the quantity asked for; part of it can ship.
 * - `sold-out`    the variant still exists but has no stock.
 * - `gone`        the variant was deactivated, or its product left the storefront.
 * - `over-limit`  the quantity is above what one order may hold of this item.
 * - `under-minimum`  the quantity is below the product's minimum run, which
 *                 only happens when the shop raised it after the line was added.
 * - `no-artwork`  the product is printed to order and the line has nothing to
 *                 print: the position its artwork was on is no longer offered.
 *
 * The cart keeps showing these lines instead of deleting them. A basket that
 * quietly empties itself looks like a bug, and the shopper is the one who
 * should decide whether to wait or remove it.
 */
export type CartLineStatus =
  | "ok"
  | "reduced"
  | "sold-out"
  | "gone"
  | "over-limit"
  | "under-minimum"
  | "no-artwork";

/** One piece of artwork on a line: which side, where on it, and its preview. */
export type CartPrint = {
  id: string;
  /** Carried so the order can keep pointing at the upload. */
  artworkId: string;
  /** Side key of the mockup ("front"), and what the shopper calls it ("Front"). */
  side: string;
  sideLabel: string;
  /** The print area's name: "Centre chest". */
  placement: string;
  /** The area's rectangle on the mockup's 1000 x 1000 canvas. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** /media/artwork/<uuid>.webp, ready for an <img> or <MockupView>. */
  previewPath: string;
};

export type CartLine = {
  id: string;
  variantId: string;
  productSlug: string;
  productName: string;
  variantLabel: string;
  /** False for a single-variant product, whose label is the filler "Default". */
  hasOptions: boolean;
  sku: string;
  imagePath: string | null;
  /** What one unit costs in this cart: the variant's price, less `bulk`. */
  unitPriceMinor: number;
  /**
   * The quantity break this line has earned, with every other line of the
   * same product counted in; null when it has earned none.
   */
  bulk: PriceBreak | null;
  compareAtMinor: number | null;
  /**
   * The shop's cost for this variant, carried only so checkout can snapshot
   * it onto the order line. Never shown to the shopper -- it is on a type the
   * cart page renders, so treat it as write-only from here down.
   */
  costMinor: number | null;
  /** What the shopper asked for. */
  qty: number;
  /** What can actually ship right now: 0 for a sold-out or withdrawn line. */
  sellableQty: number;
  stock: number;
  /** False when the product is made to order, so stock is not a ceiling. */
  trackStock: boolean;
  /** The most this line may hold: stock and the order limits, combined. */
  maxQty: number;
  /** The fewest it may hold: the product's minimum run, 1 when it has none. */
  minQty: number;
  /** Key of MOCKUPS the product is drawn on; null for a product sold as it is. */
  mockup: string | null;
  /** #rrggbb read from the variant label ("L / Navy"); null when it names no colour. */
  tint: string | null;
  /** The shopper's note to the print room about this line. */
  notes: string | null;
  /** The artwork on this line, in the mockup's side order. */
  prints: CartPrint[];
  /** sellableQty * unitPriceMinor, so an unshippable line adds nothing. */
  lineTotalMinor: number;
  status: CartLineStatus;
};

export type CartView = {
  lines: CartLine[];
  /** Sum of the quantities that can ship. */
  itemCount: number;
  /** Sum of the quantities asked for, which is what the order limits count. */
  totalQty: number;
  subtotalMinor: number;
  /** True when any line needs the shopper's attention before checkout. */
  hasIssues: boolean;
  /**
   * Set when the basket as a whole breaks an order limit -- too many units, or
   * too much money for a cash-on-delivery order. Separate from `hasIssues`
   * because nothing is wrong with the individual lines; the total is the
   * problem, and the message says which.
   *
   * Measured against the subtotal, because the cart is the shopping screen and
   * shipping is not settled until checkout. Checkout and placeOrder() re-run
   * the same check on the real total, so the number that decides is the number
   * the courier collects.
   */
  limitMessage: string | null;
  /** The limits this view was built from, so callers re-check the same ones. */
  limits: OrderLimits;
};

export const EMPTY_CART: CartView = {
  lines: [],
  itemCount: 0,
  totalQty: 0,
  subtotalMinor: 0,
  hasIssues: false,
  limitMessage: null,
  limits: LIMIT_DEFAULTS,
};

export type CartMutation = {
  ok: boolean;
  message: string;
  /** The form field a refusal is about, when it is about one. */
  field?: string;
};

// ----------------------------------------------------------------- the token

async function readToken(): Promise<string | null> {
  const store = await cookies();
  return store.get(CART_COOKIE_NAME)?.value ?? null;
}

/**
 * Finds this visitor's cart, creating one if needed.
 *
 * Only Server Actions may call this: it sets a cookie, and HTTP cannot set one
 * after the response has started streaming, so calling it while rendering
 * throws. Rendering uses getCart(), which never writes.
 */
async function getOrCreateCart(): Promise<string> {
  const token = await readToken();

  if (token) {
    const existing = await prisma.cart.findUnique({
      where: { token },
      select: { id: true },
    });
    if (existing) return existing.id;
  }

  // Either there was no cookie, or it points at a cart that no longer exists
  // (a pruned row, or a reset database in development). Mint a fresh one
  // rather than trusting a token we did not issue.
  const fresh = randomBytes(24).toString("base64url");
  const cart = await prisma.cart.create({
    data: { token: fresh },
    select: { id: true },
  });

  const store = await cookies();
  store.set(CART_COOKIE_NAME, fresh, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });

  return cart.id;
}

/**
 * The cart id for a mutation that must not create one. Null when there is none.
 *
 * Exported as `getCartId` for checkout, which has to read the basket from the
 * cookie rather than from anything the order form carries.
 */
export async function findCartId(): Promise<string | null> {
  const token = await readToken();
  if (!token) return null;
  const cart = await prisma.cart.findUnique({
    where: { token },
    select: { id: true },
  });
  return cart?.id ?? null;
}

// ------------------------------------------------------------------ reading

const LINE_SELECT = {
  id: true,
  qty: true,
  notes: true,
  variantId: true,
  prints: {
    select: {
      id: true,
      artworkId: true,
      printArea: {
        select: { side: true, name: true, x: true, y: true, w: true, h: true },
      },
      artwork: { select: { previewPath: true } },
    },
  },
  variant: {
    select: {
      sku: true,
      label: true,
      priceMinor: true,
      compareAtMinor: true,
      costMinor: true,
      stock: true,
      isActive: true,
      product: {
        select: {
          slug: true,
          name: true,
          status: true,
          trackInventory: true,
          maxPerOrder: true,
          minOrderQty: true,
          priceBreaks: { select: { minQty: true, percentOff: true } },
          mockup: true,
          printAreas: { select: { id: true, side: true } },
          images: {
            orderBy: { position: "asc" },
            take: 1,
            select: { path: true },
          },
          options: { take: 1, select: { id: true } },
        },
      },
    },
  },
} as const;

/**
 * Where a product can be printed: its print areas that sit on a side its
 * mockup actually has. Empty means the product is sold as it is.
 *
 * Both halves are needed. A product with a mockup and no areas has nowhere to
 * put artwork, and an area left over from a mockup the admin has since changed
 * names a side that is no longer drawn.
 */
function printableAreas(product: {
  mockup: string | null;
  printAreas: { id: string; side: string }[];
}): PrintAreaRef[] {
  const mockup = getMockup(product.mockup);
  if (!mockup) return [];

  return product.printAreas.flatMap((area) => {
    const side = mockup.sides.find((candidate) => candidate.key === area.side);
    return side ? [{ id: area.id, side: area.side, sideLabel: side.label }] : [];
  });
}

/**
 * This visitor's cart as the page needs it. Returns an empty cart for a visitor
 * with no cookie, so the caller never has to special-case "no cart yet".
 */
export async function getCart(): Promise<CartView> {
  await connection();
  const cartId = await findCartId();
  if (!cartId) return EMPTY_CART;

  const [limits, rows] = await Promise.all([
    getOrderLimits(),
    prisma.cartItem.findMany({
      where: { cartId },
      // The id settles two lines added in the same millisecond, so the order
      // -- and with it the quote checkout compares -- is the same every time.
      orderBy: [{ addedAt: "asc" }, { id: "asc" }],
      select: LINE_SELECT,
    }),
  ]);

  // Stock is one number per variant however many lines share it: two jobs on
  // the same shirt draw on the same shelf. It is handed out line by line,
  // oldest first, so the second job is the one that is told it is short.
  const stockLeft = new Map<string, number>();

  const listed: Omit<CartLine, "bulk">[] = rows.map((row) => {
    const { variant } = row;
    const { product } = variant;
    const withdrawn = !variant.isActive || product.status !== "PUBLISHED";
    const trackStock = product.trackInventory;
    const left = Math.max(stockLeft.get(row.variantId) ?? variant.stock, 0);
    const maxQty = lineCeiling(
      {
        trackInventory: trackStock,
        maxPerOrder: product.maxPerOrder,
        stock: left,
      },
      limits,
    );
    const minQty = lineFloor(product.minOrderQty);

    // An untracked product always ships what was asked for: there is no number
    // for it to run out of.
    const sellableQty = withdrawn
      ? 0
      : trackStock
        ? Math.min(row.qty, left)
        : row.qty;
    stockLeft.set(row.variantId, left - sellableQty);

    const mockup = getMockup(product.mockup);
    const sideOrder = (side: string) =>
      mockup?.sides.findIndex((candidate) => candidate.key === side) ?? 0;
    const prints: CartPrint[] = row.prints
      .map((print) => ({
        id: print.id,
        artworkId: print.artworkId,
        side: print.printArea.side,
        sideLabel: sideLabel(product.mockup, print.printArea.side),
        placement: print.printArea.name,
        x: print.printArea.x,
        y: print.printArea.y,
        w: print.printArea.w,
        h: print.printArea.h,
        previewPath: print.artwork.previewPath,
      }))
      .sort((a, b) => sideOrder(a.side) - sideOrder(b.side));

    // A print row goes when its print area is deleted (the foreign key
    // cascades), so a printed-to-order line can lose its artwork after it was
    // added. It must not reach the print room as a job with nothing on it.
    const blank = prints.length === 0 && printableAreas(product).length > 0;

    const status: CartLineStatus = withdrawn
      ? "gone"
      : trackStock && left <= 0
        ? "sold-out"
        : sellableQty < row.qty
          ? "reduced"
          : row.qty > maxQty
            ? "over-limit"
            : row.qty < minQty
              ? "under-minimum"
              : blank
                ? "no-artwork"
                : "ok";

    return {
      id: row.id,
      variantId: row.variantId,
      productSlug: product.slug,
      productName: product.name,
      variantLabel: variant.label,
      hasOptions: product.options.length > 0,
      sku: variant.sku,
      imagePath: product.images[0]?.path ?? null,
      unitPriceMinor: variant.priceMinor,
      compareAtMinor: variant.compareAtMinor,
      costMinor: variant.costMinor,
      qty: row.qty,
      sellableQty,
      stock: variant.stock,
      trackStock,
      maxQty,
      minQty,
      mockup: product.mockup,
      tint: colorFromLabel(variant.label),
      notes: row.notes,
      prints,
      lineTotalMinor: sellableQty * variant.priceMinor,
      status,
    };
  });

  // Quantity breaks count every line of a product together: fifty shirts
  // across four sizes are one run of fifty. Only what can ship counts, so a
  // sold-out line cannot carry the others over a threshold.
  const ofProduct = new Map<string, number>();
  for (const line of listed) {
    ofProduct.set(
      line.productSlug,
      (ofProduct.get(line.productSlug) ?? 0) + line.sellableQty,
    );
  }
  const lines: CartLine[] = listed.map((line, at) => {
    const bulk = breakFor(
      ofProduct.get(line.productSlug) ?? 0,
      rows[at].variant.product.priceBreaks,
    );
    const unitPriceMinor = priceAfter(line.unitPriceMinor, bulk);
    return {
      ...line,
      bulk,
      unitPriceMinor,
      lineTotalMinor: line.sellableQty * unitPriceMinor,
    };
  });

  const totalQty = lines.reduce((total, line) => total + line.qty, 0);
  const subtotalMinor = lines.reduce(
    (total, line) => total + line.lineTotalMinor,
    0,
  );

  return {
    lines,
    itemCount: lines.reduce((total, line) => total + line.sellableQty, 0),
    totalQty,
    subtotalMinor,
    hasIssues: lines.some((line) => line.status !== "ok"),
    limitMessage: orderLimitMessage(
      { totalQty, totalMinor: subtotalMinor },
      limits,
    ),
    limits,
  };
}

/**
 * Just the number for the header badge: how many lines are in the cart.
 *
 * Lines, not units. A print job is 250 flyers or 50 mugs, so a sum of
 * quantities would put "300" on a basket holding two things. One count
 * instead of the join above, on every page of the site; the cart page is
 * where quantities are reconciled against stock, and it is one click away.
 */
export async function getCartCount(): Promise<number> {
  await connection();
  const cartId = await findCartId();
  if (!cartId) return 0;

  return prisma.cartItem.count({ where: { cartId } });
}

// ----------------------------------------------------------------- mutating

/** What the add-to-cart form sent for one side: `art.<side>` and `area.<side>`. */
export type PrintUpload = { side: string; areaId: string; files: File[] };

/**
 * How many artwork files may be stored in an hour.
 *
 * Adding to the cart is open to anybody, and a custom line writes up to 15 MB
 * per side to disk, so without a ceiling this is the one form on the site that
 * can fill the server. Three budgets, each on something the server knows:
 *
 * - the cart, looked up from its cookie. One shopper trying a dozen designs is
 *   well inside it, and it stops one busy browser spending everybody's share;
 * - the caller's address, only where a trusted proxy attributed the request
 *   (see clientKey);
 * - everybody together. A cart cookie can simply be thrown away, so the first
 *   budget bounds nothing against somebody who means it; this one does.
 *
 * The third is a shared bucket, which lib/rate-limit.ts warns against for
 * sign-in: one script can use it up for everyone. Here that trade is the right
 * way round. The worst a flood does is make artwork uploads wait out the hour
 * while the rest of the shop carries on; without it the worst is a full disk,
 * which takes the shop with it.
 */
const UPLOAD_WINDOW_MS = 60 * 60 * 1000;
const UPLOADS_PER_CART = 30;
const UPLOADS_PER_CALLER = 60;
const UPLOADS_SITE_WIDE = 240;

/** Spends one allowance per file. Returns the refusal to show, or null. */
async function uploadRefusal(
  cartId: string,
  files: number,
): Promise<string | null> {
  const caller = await clientKey("artwork");

  for (let spent = 0; spent < files; spent += 1) {
    const refused = firstRefusal([
      {
        key: `artwork:cart:${cartId}`,
        limit: UPLOADS_PER_CART,
        windowMs: UPLOAD_WINDOW_MS,
      },
      { key: caller, limit: UPLOADS_PER_CALLER, windowMs: UPLOAD_WINDOW_MS },
      { key: "artwork:all", limit: UPLOADS_SITE_WIDE, windowMs: UPLOAD_WINDOW_MS },
    ]);
    if (refused) {
      const minutes = Math.max(1, Math.ceil(refused.retryAfterSeconds / 60));
      return `We are receiving a lot of artwork just now. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and add this again -- nothing was uploaded.`;
    }
  }
  return null;
}

/**
 * Adds a line to the cart: a variant and a quantity, and for a product that is
 * printed to order, its artwork and a note.
 *
 * Everything is decided here, at submit time, from the database. The stock the
 * shopper saw on the product page came from a Cache Function and may be
 * minutes old; the minimum, the print areas and the limits are re-read for the
 * same reason. The form's own checks are a courtesy.
 *
 * The order of the steps is the point. Every refusal that costs nothing --
 * the variant, the quantity, which artwork goes where, the size of each file
 * -- comes before the upload budget is spent, and that comes before a single
 * byte is written. So a refused add leaves nothing on disk, and a request that
 * was never going to work cannot use up the allowance.
 *
 * A line with artwork never merges with another. A line without it tops up
 * the matching line that is already there, as it always has.
 */
export async function addToCart(
  variantId: string,
  qty: number,
  job: { notes: string; uploads: PrintUpload[] } = { notes: "", uploads: [] },
): Promise<CartMutation> {
  if (!Number.isInteger(qty) || qty < 1) {
    return {
      ok: false,
      message: "Choose a quantity of at least 1.",
      field: "qty",
    };
  }

  const notes = job.notes.trim();
  if (notes.length > JOB_NOTES_MAX) {
    return {
      ok: false,
      message: `Keep the note to ${JOB_NOTES_MAX} characters or fewer. It has ${notes.length}.`,
      field: "notes",
    };
  }

  const [limits, variant] = await Promise.all([
    getOrderLimits(),
    prisma.productVariant.findUnique({
      where: { id: variantId },
      select: {
        isActive: true,
        stock: true,
        label: true,
        product: {
          select: {
            name: true,
            status: true,
            trackInventory: true,
            maxPerOrder: true,
            minOrderQty: true,
            mockup: true,
            printAreas: { select: { id: true, side: true } },
            options: { take: 1, select: { id: true } },
          },
        },
      },
    }),
  ]);

  if (!variant || !variant.isActive || variant.product.status !== "PUBLISHED") {
    return { ok: false, message: "That option is no longer available." };
  }

  const rule = {
    trackInventory: variant.product.trackInventory,
    maxPerOrder: variant.product.maxPerOrder,
    stock: variant.stock,
  };

  if (rule.trackInventory && variant.stock <= 0) {
    return { ok: false, message: "Sorry, that just sold out." };
  }

  // Which artwork goes where. The areas are this product's own, read just
  // now, so an id from another product or the other side matches nothing.
  const chosen = choosePrints(
    printableAreas(variant.product),
    job.uploads.map((upload) => ({
      side: upload.side,
      areaId: upload.areaId,
      files: upload.files.length,
    })),
  );
  if (!chosen.ok) return chosen;

  const fileFor = (side: string): File =>
    job.uploads.find((upload) => upload.side === side)!.files[0];

  for (const print of chosen.prints) {
    const file = fileFor(print.side);
    if (file.size > ARTWORK_MAX_BYTES) {
      return {
        ok: false,
        message: `${sideLabel(variant.product.mockup, print.side)}: that file is ${(file.size / (1024 * 1024)).toFixed(1)} MB, and artwork can be up to ${ARTWORK_MAX_BYTES / (1024 * 1024)} MB. Export a smaller copy and upload it again.`,
        field: `art.${print.side}`,
      };
    }
  }

  const cartId = await getOrCreateCart();

  // Only a line with no artwork has a line to merge into, and only one that
  // says the same thing to the print room: two different notes are two sets
  // of instructions, and merging would have to drop one of them.
  const existing =
    chosen.prints.length > 0
      ? null
      : await prisma.cartItem.findFirst({
          where: {
            cartId,
            variantId,
            notes: notes === "" ? null : notes,
            prints: { none: {} },
          },
          orderBy: { addedAt: "asc" },
          select: { id: true, qty: true },
        });

  const otherLines = await prisma.cartItem.aggregate({
    where: { cartId, id: { not: existing?.id ?? "" } },
    _sum: { qty: true },
  });

  const ceiling = lineCeiling(rule, limits);
  const wanted = (existing?.qty ?? 0) + qty;
  const settled = settleLineQty(
    wanted,
    lineFloor(variant.product.minOrderQty),
    ceiling,
  );
  if (!settled.ok) return { ...settled, field: "qty" };
  const capped = settled.qty;

  if (existing && capped === existing.qty) {
    // Already holding everything that can be held.
    return { ok: false, message: lineCeilingReason(rule, limits, ceiling) };
  }

  // The order-wide ceiling, counted across every line. Checked before the row
  // is written so the cart is never left in a state checkout would refuse.
  const elsewhere = otherLines._sum.qty ?? 0;
  if (
    limits.maxUnitsPerOrder > 0 &&
    elsewhere + capped > limits.maxUnitsPerOrder
  ) {
    return {
      ok: false,
      message: `One order can hold ${limits.maxUnitsPerOrder} items, and your cart already has ${elsewhere + (existing?.qty ?? 0)}.`,
    };
  }

  if (existing) {
    await prisma.cartItem.update({
      where: { id: existing.id },
      data: { qty: capped },
    });
  } else {
    const refusal = await uploadRefusal(cartId, chosen.prints.length);
    if (refusal) return { ok: false, message: refusal };

    const saved: { printAreaId: string; artworkId: string }[] = [];
    let side = "";
    try {
      for (const print of chosen.prints) {
        side = print.side;
        const artwork = await saveArtwork(fileFor(side));
        saved.push({ printAreaId: print.areaId, artworkId: artwork.id });
      }

      // One statement, so the line and its prints exist together or not at
      // all: a line that lost half its artwork would be a different job.
      await prisma.cartItem.create({
        data: {
          cartId,
          variantId,
          qty: capped,
          notes: notes === "" ? null : notes,
          prints: { create: saved },
        },
      });
    } catch (error) {
      // Artwork without its line is unreachable, so whatever was stored for
      // this add goes again -- including the first side when the second one
      // turned out not to be an image.
      await deleteArtwork(saved.map((print) => print.artworkId));
      if (error instanceof UploadError) {
        return {
          ok: false,
          message: `${sideLabel(variant.product.mockup, side)}: ${error.message}`,
          field: `art.${side}`,
        };
      }
      throw error;
    }
  }

  const label =
    variant.product.options.length > 0
      ? `${variant.product.name} (${variant.label})`
      : variant.product.name;

  if (capped < wanted) {
    return {
      ok: true,
      message: `${label} is now at ${capped}. ${lineCeilingReason(rule, limits, ceiling)}`,
    };
  }
  return { ok: true, message: `Added ${label} to your cart.` };
}

/**
 * Sets a line's quantity. Zero removes the line, which is what a 0 means here;
 * anything else has to be at least the product's minimum run.
 */
export async function setLineQty(
  itemId: string,
  qty: number,
): Promise<CartMutation> {
  if (!Number.isInteger(qty) || qty < 0) {
    return { ok: false, message: "Enter a whole quantity." };
  }

  const cartId = await findCartId();
  if (!cartId) return { ok: false, message: "Your cart has expired." };

  // Scoped by cartId: an item id from another visitor's cart finds nothing.
  const [limits, item] = await Promise.all([
    getOrderLimits(),
    prisma.cartItem.findFirst({
      where: { id: itemId, cartId },
      select: {
        id: true,
        variantId: true,
        variant: {
          select: {
            stock: true,
            isActive: true,
            product: {
              select: {
                status: true,
                trackInventory: true,
                maxPerOrder: true,
                minOrderQty: true,
              },
            },
          },
        },
      },
    }),
  ]);
  if (!item) {
    return { ok: false, message: "That item is no longer in your cart." };
  }

  if (qty === 0) {
    await prisma.cartItem.delete({ where: { id: item.id } });
    return { ok: true, message: "Item removed." };
  }

  const { product } = item.variant;
  const withdrawn = !item.variant.isActive || product.status !== "PUBLISHED";
  const rule = {
    trackInventory: product.trackInventory,
    maxPerOrder: product.maxPerOrder,
    stock: item.variant.stock,
  };

  if (withdrawn || (rule.trackInventory && item.variant.stock <= 0)) {
    return {
      ok: false,
      message: "That item cannot be ordered right now. Remove it to continue.",
    };
  }

  const ceiling = lineCeiling(rule, limits);
  const settled = settleLineQty(qty, lineFloor(product.minOrderQty), ceiling);
  if (!settled.ok) {
    return {
      ok: false,
      message: `${settled.message} The quantity was left as it was; remove the line if you no longer want it.`,
    };
  }
  const capped = settled.qty;

  const otherLines = await prisma.cartItem.aggregate({
    where: { cartId, id: { not: item.id } },
    _sum: { qty: true },
  });
  const elsewhere = otherLines._sum.qty ?? 0;
  if (
    limits.maxUnitsPerOrder > 0 &&
    elsewhere + capped > limits.maxUnitsPerOrder
  ) {
    return {
      ok: false,
      message: `One order can hold ${limits.maxUnitsPerOrder} items. Lower another line first.`,
    };
  }

  await prisma.cartItem.update({
    where: { id: item.id },
    data: { qty: capped },
  });

  if (capped < qty) {
    return {
      ok: true,
      message: `The quantity is now ${capped}. ${lineCeilingReason(rule, limits, ceiling)}`,
    };
  }
  return { ok: true, message: "Quantity updated." };
}

// shortcut: removing a line leaves its artwork files in place until the
// housekeeping sweep (lib/carts-admin.ts) clears what nothing points at;
// delete here instead if disk use between sweeps ever matters.
export async function removeLine(itemId: string): Promise<CartMutation> {
  const cartId = await findCartId();
  if (!cartId) return { ok: false, message: "Your cart has expired." };

  const removed = await prisma.cartItem.deleteMany({
    where: { id: itemId, cartId },
  });
  if (removed.count === 0) {
    return { ok: false, message: "That item was already gone." };
  }
  return { ok: true, message: "Item removed." };
}

export async function clearCart(): Promise<CartMutation> {
  const cartId = await findCartId();
  if (!cartId) return { ok: false, message: "Your cart is already empty." };

  await prisma.cartItem.deleteMany({ where: { cartId } });
  return { ok: true, message: "Cart emptied." };
}

// ------------------------------------------------------------------- totals

/**
 * Shipping for a subtotal, from the store settings.
 *
 * Lives here rather than in the cart page because checkout has to charge the
 * same number the cart promised; two copies of this rule would eventually
 * disagree. A threshold of 0 means "always free".
 */
export function shippingMinorFor(
  subtotalMinor: number,
  settings: StoreSettings,
): number {
  if (subtotalMinor <= 0) return 0;
  if (subtotalMinor >= settings.shippingFreeThresholdMinor) return 0;
  return settings.shippingFlatMinor;
}
