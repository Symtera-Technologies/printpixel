import "server-only";
import { prisma } from "../prisma";
import { saveImageBuffer } from "../uploads";
import { fetchRemoteImage } from "./fetch-image";
import {
  bumpCounters,
  loadBatch,
  parseBatchFile,
  progressOf,
  setStatus,
  type ChunkProgress,
} from "./batches";

/**
 * Fetches the product photographs, as a second pass over a batch whose
 * products are already in.
 *
 * Two passes rather than one, because the media server is the part most likely
 * to be gone: a shop that has already taken WordPress down imports with its
 * catalogue intact and its photographs missing, which is a bad afternoon
 * rather than a failed migration. A fetch that fails is recorded on its
 * product's row and never changes that row's outcome -- the product did
 * import.
 *
 * The chunk is 5, not the products' 25: at a 15-second cap per fetch, 25
 * images is a six-minute request, which is the thing chunking exists to avoid.
 */

const DEFAULT_CHUNK = 5;

type PendingImage = {
  rowId: string;
  productId: string;
  productName: string;
  url: string;
  position: number;
};

/**
 * Every image this batch owes, in file order.
 *
 * The cursor is `imageDone + imageFailed`, which works because the order is
 * derived from the file and so is identical on every run. That is what lets a
 * batch that died among its photographs pick up where it stopped without a
 * per-image ledger table.
 */
async function pendingImages(batch: {
  id: string;
  kind: string;
  storagePath: string | null;
  mapping: string | null;
  imageDone: number;
  imageFailed: number;
}): Promise<PendingImage[]> {
  const parsed = await parseBatchFile(batch);
  if (parsed.kind !== "products") return [];

  const rows = await prisma.importRow.findMany({
    where: { batchId: batch.id, outcome: "CREATED", targetId: { not: null } },
    orderBy: { rowNumber: "asc" },
    select: { id: true, sourceRef: true, targetId: true },
  });

  const unitByRef = new Map(parsed.units.map((unit) => [unit.sourceRef, unit]));
  const all: PendingImage[] = [];

  for (const row of rows) {
    const draft = unitByRef.get(row.sourceRef)?.data;
    if (!draft) continue;

    draft.imageUrls.forEach((url, position) => {
      all.push({
        rowId: row.id,
        productId: row.targetId as string,
        productName: draft.name,
        url,
        position,
      });
    });
  }

  return all.slice(batch.imageDone + batch.imageFailed);
}

/** Appends a line to a row's message without losing what is already there. */
async function noteOnRow(rowId: string, note: string): Promise<void> {
  const row = await prisma.importRow.findUnique({
    where: { id: rowId },
    select: { message: true },
  });

  await prisma.importRow.update({
    where: { id: rowId },
    data: { message: [row?.message, note].filter(Boolean).join(" ") },
  });
}

export async function runImageChunk(
  batchId: string,
  limit: number = DEFAULT_CHUNK,
): Promise<ChunkProgress> {
  const batch = await loadBatch(batchId);
  if (batch.status !== "IMAGES") return progressOf(batch);

  const pending = await pendingImages(batch);
  if (pending.length === 0) {
    await setStatus(batchId, "DONE", true);
    return progressOf(await loadBatch(batchId));
  }

  for (const image of pending.slice(0, limit)) {
    try {
      // Idempotent on resume: a chunk that died between saving the file and
      // bumping the counter would otherwise fetch this one twice.
      const already = await prisma.productImage.findFirst({
        where: { productId: image.productId, position: image.position },
        select: { id: true },
      });

      if (!already) {
        const bytes = await fetchRemoteImage(image.url);
        const path = await saveImageBuffer(bytes, "products");

        await prisma.productImage.create({
          data: {
            productId: image.productId,
            path,
            alt: image.productName,
            position: image.position,
          },
        });
      }

      await bumpCounters(batchId, { imageDone: 1 });
    } catch (error) {
      await noteOnRow(
        image.rowId,
        `Could not fetch ${image.url}: ${error instanceof Error ? error.message : String(error)}`,
      );
      await bumpCounters(batchId, { imageFailed: 1 });
    }
  }

  const after = await loadBatch(batchId);
  if (after.imageDone + after.imageFailed >= after.imageTotal) {
    await setStatus(batchId, "DONE", true);
    return progressOf(await loadBatch(batchId));
  }

  return progressOf(after);
}
