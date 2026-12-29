"use server";

import { updateTag } from "next/cache";
import { requireOwner } from "@/lib/auth";
import { TAGS } from "@/lib/cache-tags";
import {
  ImportError,
  loadBatch,
  previewBatch,
  setMapping,
  setOptions,
  setStatus,
  type ChunkProgress,
} from "@/lib/import/batches";
import { ORDER_FIELDS, missingRequired } from "@/lib/import/mapping";
import { runProductChunk } from "@/lib/import/run-products";
import { runOrderChunk } from "@/lib/import/run-orders";
import { runImageChunk } from "@/lib/import/run-images";
import { createRestBatch, runFetchChunk } from "@/lib/import/run-fetch";
import { WooApiError } from "@/lib/import/woo-rest-fetch";
import { parseCsv } from "@/lib/csv";
import { readImportFile } from "@/lib/import-storage";
import {
  ImportKindSchema,
  ImportOptionsSchema,
  WooConnectionSchema,
  fieldErrors,
} from "@/lib/validation";
import { failed, succeeded, type ActionState } from "@/lib/action-state";

/**
 * The chunk loop needs the numbers back, so the state carries them.
 *
 * `batchId` is for the connect form only: its first press is what creates the
 * batch, so the id has to come back to the form before its second press.
 */
export type ImportActionState = ActionState & {
  progress?: ChunkProgress;
  batchId?: string;
};

/**
 * Cache invalidation lives here rather than in the runners.
 *
 * next/cache throws outside a request, and the runners are called directly by
 * the test harness as well as by these actions -- so the library stays pure
 * about it and the action, which always has a request, does the invalidating.
 */
function invalidate(kind: string): void {
  updateTag(TAGS.imports);
  if (kind === "products") {
    updateTag(TAGS.products);
    updateTag(TAGS.categories);
  }
}

function optionsFrom(formData: FormData) {
  return ImportOptionsSchema.safeParse({
    updateExisting: formData.get("updateExisting") === "on",
    importImages: formData.get("importImages") === "on",
    defaultStatus: String(formData.get("defaultStatus") ?? "DRAFT"),
  });
}

export async function saveMappingAction(
  _previous: ImportActionState,
  formData: FormData,
): Promise<ImportActionState> {
  await requireOwner();

  const batchId = String(formData.get("batchId") ?? "");
  const batch = await loadBatch(batchId);
  if (!batch.storagePath) {
    return failed("The uploaded file for this import has been cleared.");
  }

  // The headers the file actually has, so a mapping cannot name a column that
  // is not there and quietly read as blank.
  const headers = new Set(parseCsv(await readImportFile(batch.storagePath))[0] ?? []);

  const mapping: Record<string, string> = {};
  for (const field of ORDER_FIELDS) {
    const chosen = String(formData.get(`map_${field.key}`) ?? "").trim();
    if (chosen === "") continue;

    if (!headers.has(chosen)) {
      return failed(`"${chosen}" is not a column in this file.`);
    }
    mapping[field.key] = chosen;
  }

  const missing = missingRequired(mapping);
  if (missing.length > 0) {
    const labels = ORDER_FIELDS.filter((field) => missing.includes(field.key)).map(
      (field) => field.label,
    );
    return failed(`Choose a column for: ${labels.join(", ")}.`);
  }

  await setMapping(batchId, mapping);
  updateTag(TAGS.imports);

  return succeeded("Mapping saved. Now check the preview.");
}

export async function previewBatchAction(
  _previous: ImportActionState,
  formData: FormData,
): Promise<ImportActionState> {
  await requireOwner();

  const batchId = String(formData.get("batchId") ?? "");
  const options = optionsFrom(formData);
  if (!options.success) {
    return failed("Check the import options.", fieldErrors(options.error));
  }

  await setOptions(batchId, options.data);

  try {
    const summary = await previewBatch(batchId);
    updateTag(TAGS.imports);

    const problems = summary.failedUnits
      ? ` ${summary.failedUnits} row${summary.failedUnits === 1 ? "" : "s"} cannot be imported; the list is below.`
      : "";

    return succeeded(
      `Read ${summary.totalUnits} ${summary.kind === "products" ? "product" : "order"}${summary.totalUnits === 1 ? "" : "s"}. Nothing has been written yet.${problems}`,
    );
  } catch (error) {
    if (error instanceof ImportError) return failed(error.message);
    throw error;
  }
}

/**
 * One chunk of work.
 *
 * Called in a loop by the client, and once per press by the no-JavaScript
 * fallback -- which is why it returns progress rather than running to
 * completion: a request that imported 2,000 products would be a request that
 * timed out.
 */
export async function runChunkAction(
  _previous: ImportActionState,
  formData: FormData,
): Promise<ImportActionState> {
  await requireOwner();

  const batchId = String(formData.get("batchId") ?? "");

  try {
    const batch = await loadBatch(batchId);

    const progress =
      batch.status === "IMAGES"
        ? await runImageChunk(batchId)
        : batch.kind === "products"
          ? await runProductChunk(batchId)
          : await runOrderChunk(batchId);

    invalidate(batch.kind);

    if (!progress.finished) {
      return { ok: true, progress };
    }

    return {
      ...succeeded(
        `Finished: ${progress.created} created, ${progress.updated} updated, ${progress.skipped} skipped, ${progress.failed} failed.`,
      ),
      progress,
    };
  } catch (error) {
    if (error instanceof ImportError) return failed(error.message);
    return failed(error instanceof Error ? error.message : "That import could not be run.");
  }
}

/**
 * One page of a connected shop, and the batch to put it in.
 *
 * The key pair arrives with every call and is never written anywhere: it lives
 * in the form the owner typed it into, for as long as that page is open. A
 * consumer secret stored on the batch would outlive the import that needed it,
 * sit in backups, and show up in the next database dump somebody shares -- for
 * a thing the shop owner can re-create in WooCommerce in thirty seconds.
 *
 * The cost is honest and small: closing the tab mid-fetch means pasting the
 * key again to carry on, which the screen says.
 */
export async function fetchChunkAction(
  _previous: ImportActionState,
  formData: FormData,
): Promise<ImportActionState> {
  const admin = await requireOwner();

  const connection = WooConnectionSchema.safeParse({
    storeUrl: formData.get("storeUrl"),
    consumerKey: formData.get("consumerKey"),
    consumerSecret: formData.get("consumerSecret"),
  });
  if (!connection.success) {
    return failed("Check the shop address and key.", fieldErrors(connection.error));
  }

  // Which of the two the shop is asked for only matters while opening the
  // batch; afterwards the batch itself says. Which is why the screen can lock
  // that one field while it works, and a locked field is not in the body.
  const existing = String(formData.get("batchId") ?? "");

  try {
    let batchId = existing;
    if (!batchId) {
      const kind = ImportKindSchema.safeParse(formData.get("kind"));
      if (!kind.success) {
        return failed("Choose whether to bring across products or orders.");
      }

      batchId = await createRestBatch({
        kind: kind.data,
        storeUrl: connection.data.storeUrl,
        startedById: admin.id,
      });
    }

    const progress = await runFetchChunk(batchId, connection.data);
    updateTag(TAGS.imports);

    return {
      ...(progress.finished
        ? succeeded(`Read ${progress.done} from the shop. Nothing has been written here yet.`)
        : { ok: true }),
      batchId,
      progress,
    };
  } catch (error) {
    if (error instanceof WooApiError || error instanceof ImportError) {
      return { ...failed(error.message), batchId: existing || undefined };
    }
    throw error;
  }
}

export async function cancelBatchAction(
  _previous: ImportActionState,
  formData: FormData,
): Promise<ImportActionState> {
  await requireOwner();

  const batchId = String(formData.get("batchId") ?? "");
  const batch = await loadBatch(batchId);

  if (batch.status === "DONE") {
    return failed("That import has already finished.");
  }

  await setStatus(batchId, "CANCELLED", true);
  updateTag(TAGS.imports);

  return succeeded(
    "Import stopped. Anything already imported stays, and its record is kept so re-running the file will not duplicate it.",
  );
}
