import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "../prisma";
import { parseCsv, toCsv, withBom } from "../csv";
import { deleteImportFile, readImportFile } from "../import-storage";
import { isWooProductHeader, parseWooProducts } from "./woo-products";
import { parseWooOrders, type ItemLayout } from "./woo-orders";
import { missingRequired } from "./mapping";
import { REST_SOURCE, readSnapshot } from "./snapshot";
import type { ParsedUnit, RowOutcome, WooProductDraft } from "./types";
import type { WooOrderDraft } from "./woo-orders";

/**
 * The bookkeeping every import runs on.
 *
 * ImportRow is three things at once, which is why it is worth its own table:
 * the progress bar, the resume point, and -- through `sourceRef` -- the
 * idempotency key that stops a second run of the same file duplicating a
 * catalogue. Product and Order deliberately carry no WordPress-shaped column,
 * so this ledger is the ONLY record that a thing was imported. It is never
 * swept; see sweepImportFiles.
 */

export type ImportKind = "products" | "orders";

export type ImportOptions = {
  updateExisting: boolean;
  importImages: boolean;
  defaultStatus: "DRAFT" | "PUBLISHED";
};

export const DEFAULT_OPTIONS: ImportOptions = {
  // An import never touches data the owner typed by hand unless asked.
  updateExisting: false,
  importImages: true,
  // A bad import stays invisible to shoppers until the owner has looked at it.
  defaultStatus: "DRAFT",
};

export type PreviewProblem = { rowNumber: number; sourceRef: string; message: string };

export type PreviewSummary = {
  kind: ImportKind;
  totalUnits: number;
  failedUnits: number;
  productCount?: number;
  variableCount?: number;
  variationCount?: number;
  imageCount?: number;
  orderCount?: number;
  itemCount?: number;
  layout?: ItemLayout;
  droppedColumns: string[];
  /** The first 50, which is as many as a screen can usefully show. */
  problems: PreviewProblem[];
};

export type ClaimedRow = { id: string; rowNumber: number; sourceRef: string };

export type ChunkProgress = {
  done: number;
  total: number;
  finished: boolean;
  status: string;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
};

const PREVIEW_PROBLEM_LIMIT = 50;

export class ImportError extends Error {}

// ------------------------------------------------------------------ loading

export async function loadBatch(batchId: string) {
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch) throw new ImportError("That import no longer exists.");
  return batch;
}

export function optionsOf(batch: { options: string | null }): ImportOptions {
  if (!batch.options) return DEFAULT_OPTIONS;

  try {
    return { ...DEFAULT_OPTIONS, ...(JSON.parse(batch.options) as Partial<ImportOptions>) };
  } catch {
    return DEFAULT_OPTIONS;
  }
}

export function mappingOf(batch: { mapping: string | null }): Record<string, string> {
  if (!batch.mapping) return {};

  try {
    return JSON.parse(batch.mapping) as Record<string, string>;
  } catch {
    return {};
  }
}

export function progressOf(batch: {
  status: string;
  doneRows: number;
  totalRows: number;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  imageDone: number;
  imageFailed: number;
  imageTotal: number;
}): ChunkProgress {
  const onImages = batch.status === "IMAGES";

  return {
    done: onImages ? batch.imageDone + batch.imageFailed : batch.doneRows,
    total: onImages ? batch.imageTotal : batch.totalRows,
    finished: batch.status === "DONE" || batch.status === "FAILED" || batch.status === "CANCELLED",
    status: batch.status,
    created: batch.created,
    updated: batch.updated,
    skipped: batch.skipped,
    failed: batch.failed,
  };
}

// ------------------------------------------------------------------ parsing

/**
 * The file re-read and re-parsed. Called once per chunk, never once per row:
 * a 2,000-row file parsed per row would be 2,000 reads of 20MB.
 */
export async function parseBatchFile(batch: {
  kind: string;
  source?: string;
  storagePath: string | null;
  mapping: string | null;
}): Promise<
  | { kind: "products"; units: ParsedUnit<WooProductDraft>[]; droppedColumns: string[] }
  | { kind: "orders"; units: ParsedUnit<WooOrderDraft>[]; layout: ItemLayout }
> {
  if (!batch.storagePath) {
    throw new ImportError(
      "The uploaded file for this import has been cleared. Upload it again to re-run it.",
    );
  }

  // A connected import has already been read: its units were mapped when they
  // were fetched and written to a snapshot, so there is nothing left to parse.
  // That snapshot is the single seam between the two sources -- everything
  // downstream of here cannot tell them apart.
  if (batch.source === REST_SOURCE) {
    const units = await readSnapshot(batch.storagePath, batch.kind);

    return batch.kind === "products"
      ? {
          kind: "products",
          units: units as ParsedUnit<WooProductDraft>[],
          droppedColumns: [],
        }
      : {
          kind: "orders",
          units: units as ParsedUnit<WooOrderDraft>[],
          layout: "row-per-item",
        };
  }

  const rows = parseCsv(await readImportFile(batch.storagePath));
  if (rows.length === 0) throw new ImportError("That file has no rows in it.");

  if (batch.kind === "products") {
    if (!isWooProductHeader(rows[0])) {
      throw new ImportError(
        "This does not look like a WooCommerce product export. Export it from Products → Export in the WooCommerce admin; the file needs Type, SKU, Regular price and Parent columns.",
      );
    }
    return { kind: "products", ...parseWooProducts(rows) };
  }

  const mapping = mappingOf(batch);
  const missing = missingRequired(mapping);
  if (missing.length > 0) {
    throw new ImportError(`Map a column for: ${missing.join(", ")}.`);
  }

  return { kind: "orders", ...parseWooOrders(rows, mapping) };
}

// ----------------------------------------------------------------- creation

export async function createBatch(input: {
  kind: ImportKind;
  filename: string;
  storagePath: string;
  startedById: string;
}): Promise<string> {
  const batch = await prisma.importBatch.create({
    data: { ...input, status: "PENDING" },
    select: { id: true },
  });
  return batch.id;
}

export async function setMapping(
  batchId: string,
  mapping: Record<string, string>,
): Promise<void> {
  await prisma.importBatch.update({
    where: { id: batchId },
    data: { mapping: JSON.stringify(mapping) },
  });
}

export async function setOptions(batchId: string, options: ImportOptions): Promise<void> {
  await prisma.importBatch.update({
    where: { id: batchId },
    data: { options: JSON.stringify(options) },
  });
}

// ------------------------------------------------------------------ preview

/**
 * Parses the whole file, writes the PENDING ledger, and reports what would
 * happen. No product and no order is written here.
 *
 * The ledger IS written, and that is deliberate: it is the import's own
 * bookkeeping rather than store data, and writing it now is what lets each
 * chunk claim work with a conditional update instead of re-parsing a 25MB
 * file eighty times. A batch abandoned at preview leaves nothing but its own
 * rows.
 */
export async function previewBatch(batchId: string): Promise<PreviewSummary> {
  const batch = await loadBatch(batchId);

  let parsed: Awaited<ReturnType<typeof parseBatchFile>>;
  try {
    parsed = await parseBatchFile(batch);
  } catch (error) {
    // A file we cannot read is the end of this batch, not a pause in it. Left
    // at PENDING it would sit in the history looking like unfinished work and
    // offering a Preview button that throws the same error again.
    await setStatus(batchId, "FAILED", true);
    throw error;
  }

  // Re-previewing after a mapping change replaces the ledger rather than
  // adding to it.
  await prisma.importRow.deleteMany({ where: { batchId } });

  const units: ParsedUnit<unknown>[] = parsed.units;
  if (units.length > 0) {
    await prisma.importRow.createMany({
      data: units.map((unit) => ({
        batchId,
        rowNumber: unit.rowNumber,
        sourceRef: unit.sourceRef,
        outcome: unit.error === null ? "PENDING" : "FAILED",
        message: unit.error,
      })),
    });
  }

  const failedUnits = units.filter((unit) => unit.error !== null).length;
  const problems = units
    .filter((unit) => unit.error !== null)
    .slice(0, PREVIEW_PROBLEM_LIMIT)
    .map((unit) => ({
      rowNumber: unit.rowNumber,
      sourceRef: unit.sourceRef,
      message: unit.error ?? "",
    }));

  const summary: PreviewSummary =
    parsed.kind === "products"
      ? {
          kind: "products",
          totalUnits: units.length,
          failedUnits,
          productCount: units.filter((unit) => unit.data !== null).length,
          variableCount: parsed.units.filter((unit) => (unit.data?.options.length ?? 0) > 0).length,
          variationCount: parsed.units.reduce(
            (count, unit) => count + (unit.data?.variants.length ?? 0),
            0,
          ),
          imageCount: parsed.units.reduce(
            (count, unit) => count + (unit.data?.imageUrls.length ?? 0),
            0,
          ),
          droppedColumns: parsed.droppedColumns,
          problems,
        }
      : {
          kind: "orders",
          totalUnits: units.length,
          failedUnits,
          orderCount: units.filter((unit) => unit.data !== null).length,
          itemCount: parsed.units.reduce(
            (count, unit) => count + (unit.data?.items.length ?? 0),
            0,
          ),
          layout: parsed.layout,
          droppedColumns: [],
          problems,
        };

  await prisma.importBatch.update({
    where: { id: batchId },
    data: {
      status: "PREVIEWED",
      totalRows: units.length,
      doneRows: failedUnits,
      created: 0,
      updated: 0,
      skipped: 0,
      failed: failedUnits,
      imageTotal: summary.imageCount ?? 0,
      imageDone: 0,
      imageFailed: 0,
      finishedAt: null,
    },
  });

  return summary;
}

// ----------------------------------------------------------------- claiming

/**
 * Takes up to `limit` pending rows for this chunk.
 *
 * The claim lives in the WRITE, not in a decision taken on a read that nothing
 * holds -- the same shape claimOrderForMember uses. Two admin tabs committing
 * the same batch therefore get disjoint sets: both select the same ids, both
 * try to update them, and the second update matches no rows because the
 * outcome is no longer PENDING. The loser simply gets fewer rows, which the
 * loop handles by asking again.
 */
/**
 * How long a claim is honoured before it is treated as dead.
 *
 * A chunk is 25 rows and each row is a handful of queries, so a healthy chunk
 * is seconds. Ten minutes is far outside that, which is the point: the window
 * has to be long enough that a slow-but-living chunk is never robbed, and
 * short enough that an owner whose server restarted mid-import can press
 * Resume rather than start again.
 */
const STALE_CLAIM_MS = 10 * 60 * 1000;

/**
 * Offers back the rows of a chunk that never finished.
 *
 * Claiming only ever looks at PENDING rows, so without this a process that
 * died between claiming and recording would strand its rows as CLAIMED for
 * good -- and the next Resume, finding nothing to claim, would read that as
 * "no work left" and mark the batch DONE with part of the catalogue silently
 * missing.
 */
async function releaseStaleClaims(batchId: string): Promise<number> {
  const { count } = await prisma.importRow.updateMany({
    where: {
      batchId,
      outcome: "CLAIMED",
      claimedAt: { lt: new Date(Date.now() - STALE_CLAIM_MS) },
    },
    data: { outcome: "PENDING", claimToken: null, claimedAt: null },
  });
  return count;
}

/**
 * Rows of this batch that are neither finished nor abandoned: still waiting,
 * or held by a chunk that is plausibly still running. A batch with any of
 * these left is not finished, whatever this chunk managed to claim.
 */
export async function outstandingRows(batchId: string): Promise<number> {
  return prisma.importRow.count({
    where: { batchId, outcome: { in: ["PENDING", "CLAIMED"] } },
  });
}

export async function claimRows(batchId: string, limit: number): Promise<ClaimedRow[]> {
  await releaseStaleClaims(batchId);

  const candidates = await prisma.importRow.findMany({
    where: { batchId, outcome: "PENDING" },
    orderBy: { rowNumber: "asc" },
    take: limit,
    select: { id: true },
  });
  if (candidates.length === 0) return [];

  const claimToken = randomUUID();
  await prisma.importRow.updateMany({
    where: { id: { in: candidates.map((row) => row.id) }, outcome: "PENDING" },
    data: { outcome: "CLAIMED", claimToken, claimedAt: new Date() },
  });

  return prisma.importRow.findMany({
    where: { batchId, claimToken },
    orderBy: { rowNumber: "asc" },
    select: { id: true, rowNumber: true, sourceRef: true },
  });
}

export async function recordOutcome(
  rowId: string,
  outcome: RowOutcome,
  message: string | null,
  targetId: string | null,
): Promise<void> {
  await prisma.importRow.update({
    where: { id: rowId },
    data: { outcome, message, targetId, claimToken: null },
  });
}

/**
 * Has this source reference already been imported, and does what it produced
 * still exist?
 *
 * A target deleted since is NOT a reason to skip: the owner removed it, and
 * re-importing is how they get it back.
 */
export async function alreadyImported(
  kind: ImportKind,
  sourceRef: string,
): Promise<{ targetId: string } | null> {
  const rows = await prisma.importRow.findMany({
    where: {
      sourceRef,
      outcome: { in: ["CREATED", "UPDATED"] },
      targetId: { not: null },
      batch: { kind },
    },
    orderBy: { id: "desc" },
    select: { targetId: true },
    take: 10,
  });

  for (const row of rows) {
    const targetId = row.targetId as string;
    const exists =
      kind === "products"
        ? await prisma.product.findUnique({ where: { id: targetId }, select: { id: true } })
        : await prisma.order.findUnique({ where: { id: targetId }, select: { id: true } });

    if (exists) return { targetId };
  }
  return null;
}

// ------------------------------------------------------------------ counters

export async function bumpCounters(
  batchId: string,
  delta: Partial<Record<"doneRows" | "created" | "updated" | "skipped" | "failed" | "imageDone" | "imageFailed", number>>,
): Promise<void> {
  const data: Record<string, { increment: number }> = {};
  for (const [field, amount] of Object.entries(delta)) {
    if (amount) data[field] = { increment: amount };
  }
  if (Object.keys(data).length === 0) return;

  await prisma.importBatch.update({ where: { id: batchId }, data });
}

export async function setStatus(
  batchId: string,
  status: string,
  finished = false,
): Promise<void> {
  await prisma.importBatch.update({
    where: { id: batchId },
    data: { status, ...(finished ? { finishedAt: new Date() } : {}) },
  });
}

// ------------------------------------------------------------------- report

export async function batchReportCsv(batchId: string): Promise<string> {
  const rows = await prisma.importRow.findMany({
    where: { batchId },
    orderBy: { rowNumber: "asc" },
    select: { rowNumber: true, sourceRef: true, outcome: true, message: true },
  });

  return withBom(
    toCsv(
      ["Row", "Reference", "Outcome", "Detail"],
      rows.map((row) => [row.rowNumber, row.sourceRef, row.outcome, row.message ?? ""]),
    ),
  );
}

// -------------------------------------------------------------------- sweep

/**
 * Deletes the stored CSV of old batches. The ledger rows stay FOREVER.
 *
 * Re-runnability rests entirely on ImportRow, because there is deliberately no
 * source-reference column on Product or Order. Expiring the rows would turn
 * "import the same file twice" from a no-op into a duplicated catalogue --
 * silently, and only for the people who waited a month. The rows are a few
 * hundred bytes each; the 25MB files are what is worth reclaiming.
 */
export async function sweepImportFiles(olderThanDays: number): Promise<number> {
  const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);

  const batches = await prisma.importBatch.findMany({
    where: { createdAt: { lt: cutoff }, storagePath: { not: null } },
    select: { id: true, storagePath: true },
  });

  for (const batch of batches) {
    await deleteImportFile(batch.storagePath as string);
    await prisma.importBatch.update({
      where: { id: batch.id },
      data: { storagePath: null },
    });
  }

  return batches.length;
}
