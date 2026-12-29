import "server-only";
import { prisma } from "../prisma";
import { orderNumber } from "../orders";
import {
  alreadyImported,
  bumpCounters,
  claimRows,
  loadBatch,
  outstandingRows,
  parseBatchFile,
  progressOf,
  recordOutcome,
  setStatus,
  type ChunkProgress,
} from "./batches";
import type { ParsedUnit } from "./types";
import type { WooOrderDraft } from "./woo-orders";

/**
 * Writes one chunk of an order import.
 *
 * Two things are deliberately NOT done here.
 *
 * Nothing moves stock. These orders were fulfilled months ago; decrementing
 * now would corrupt the stock numbers that arrived with the product import an
 * hour earlier. (The matching half of that promise lives in cancelOrder: an
 * imported order does not put units back either, because none were taken.)
 *
 * And no order keeps its WooCommerce number. See mintNumber below.
 */

const DEFAULT_CHUNK = 25;

/**
 * A fresh order number from the same generator every real order uses.
 *
 * An imported order has to be indistinguishable in SHAPE from a real one,
 * because lookupOrderReceipt() tests `/^ORD-\d{6}-[A-Z0-9]{6}$/` before it
 * touches the database and claimOrderForMember() wraps it. An order numbered
 * "1234" could never be opened by the customer it belongs to and never
 * attached to their account -- which would hollow out the whole reason
 * imported orders are guest orders. The random tail is also the only thing
 * between a sequential number and an enumeration hole.
 *
 * The WooCommerce number is not lost: it goes on the imported event, and the
 * admin order search matches it.
 */
async function mintNumber(): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = orderNumber(new Date());
    const taken = await prisma.order.findUnique({
      where: { number: candidate },
      select: { id: true },
    });
    if (!taken) return candidate;
  }
  throw new Error("Could not mint an unused order number.");
}

function importedMessage(
  draft: WooOrderDraft,
  batch: { id: string; filename: string; startedById: string },
): string {
  const parts = [
    `Imported from ${batch.filename} (batch ${batch.id}, by ${batch.startedById}).`,
    `WooCommerce order number: ${draft.sourceNumber}.`,
  ];

  if (draft.sourceStatus) parts.push(`Original status: ${draft.sourceStatus}.`);
  if (draft.reconcileNote) parts.push(draft.reconcileNote);
  parts.push("No stock was moved for this order.");

  return parts.join(" ");
}

async function importUnit(
  unit: ParsedUnit<WooOrderDraft>,
  batch: { id: string; filename: string; startedById: string },
): Promise<{ outcome: "CREATED" | "SKIPPED"; message: string; targetId: string }> {
  const draft = unit.data;
  if (!draft) throw new Error(unit.error ?? "This row could not be read.");

  const seen = await alreadyImported("orders", unit.sourceRef);
  if (seen) {
    return {
      outcome: "SKIPPED",
      message: "This order was imported by an earlier run and still exists.",
      targetId: seen.targetId,
    };
  }

  // Line items are matched to variants by SKU. A miss is legal and intended:
  // OrderItem.variantId is nullable and every column that matters is
  // snapshotted, which is what lets order history outlive the catalogue.
  const skus = draft.items
    .map((item) => item.sku)
    .filter((sku): sku is string => sku !== null);

  const variants = skus.length
    ? await prisma.productVariant.findMany({
        where: { sku: { in: skus } },
        select: { id: true, sku: true, product: { select: { images: { take: 1, orderBy: { position: "asc" }, select: { path: true } } } } },
      })
    : [];
  const variantBySku = new Map(variants.map((variant) => [variant.sku, variant]));

  const number = await mintNumber();

  const order = await prisma.order.create({
    data: {
      number,
      // Guest orders, always. A returning shopper attaches their history with
      // claimOrderForMember(), which proves ownership rather than trusting an
      // email address nobody verified.
      customerId: null,
      customerName: draft.customerName,
      email: draft.email,
      phone: draft.phone,
      address1: draft.address1,
      address2: draft.address2,
      city: draft.city,
      state: draft.state,
      postalCode: draft.postalCode,
      country: draft.country,
      subtotalMinor: draft.subtotalMinor,
      shippingMinor: draft.shippingMinor,
      discountMinor: draft.discountMinor,
      totalMinor: draft.totalMinor,
      status: draft.status,
      paymentStatus: draft.paymentStatus,
      paymentMethod: draft.paymentMethod,
      placedAt: draft.placedAt,
      items: {
        create: draft.items.map((item) => {
          const variant = item.sku ? variantBySku.get(item.sku) : undefined;
          return {
            variantId: variant?.id ?? null,
            productName: item.productName,
            variantLabel: "",
            sku: item.sku ?? "",
            unitPriceMinor: item.unitPriceMinor,
            qty: item.qty,
            lineTotalMinor: item.unitPriceMinor * item.qty,
            imagePath: variant?.product.images[0]?.path ?? null,
          };
        }),
      },
      events: {
        create: {
          type: "imported",
          message: importedMessage(draft, batch),
        },
      },
    },
    select: { id: true },
  });

  return {
    outcome: "CREATED",
    message: `Imported as ${number} with ${draft.items.length} item${draft.items.length === 1 ? "" : "s"}.`,
    targetId: order.id,
  };
}

export async function runOrderChunk(
  batchId: string,
  limit: number = DEFAULT_CHUNK,
): Promise<ChunkProgress> {
  const batch = await loadBatch(batchId);
  if (batch.kind !== "orders") throw new Error("That import is not an order import.");

  // Items are matched to variants by SKU, so products have to be in first or
  // every imported order arrives without a product breakdown.
  const productsImported = await prisma.importBatch.count({
    where: { kind: "products", status: "DONE" },
  });
  if (productsImported === 0) {
    throw new Error(
      "Import your products before your orders: order line items are matched to products by SKU, and nothing would match yet.",
    );
  }

  if (batch.status === "PREVIEWED") await setStatus(batchId, "RUNNING");

  const claimed = await claimRows(batchId, limit);
  if (claimed.length === 0) {
    // As in run-products: rows another tab is still working are not rows that
    // are done, and a DONE here would hide missing order history.
    if (await outstandingRows(batchId)) return progressOf(await loadBatch(batchId));

    if (batch.status !== "DONE") await setStatus(batchId, "DONE", true);
    return progressOf(await loadBatch(batchId));
  }

  const parsed = await parseBatchFile(batch);
  if (parsed.kind !== "orders") throw new Error("That import is not an order import.");

  const unitByRef = new Map(parsed.units.map((unit) => [unit.sourceRef, unit]));

  for (const row of claimed) {
    const unit = unitByRef.get(row.sourceRef);

    try {
      if (!unit) throw new Error("This row is no longer in the file.");

      const result = await importUnit(unit, batch);
      await recordOutcome(row.id, result.outcome, result.message, result.targetId);
      await bumpCounters(batchId, {
        doneRows: 1,
        created: result.outcome === "CREATED" ? 1 : 0,
        skipped: result.outcome === "SKIPPED" ? 1 : 0,
      });
    } catch (error) {
      await recordOutcome(
        row.id,
        "FAILED",
        error instanceof Error ? error.message : String(error),
        null,
      );
      await bumpCounters(batchId, { doneRows: 1, failed: 1 });
    }
  }

  return progressOf(await loadBatch(batchId));
}
