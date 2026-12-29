import "server-only";
import { prisma } from "../prisma";
import { appendImportLines, createImportSnapshot } from "../import-storage";
import { ImportError, type ChunkProgress, type ImportKind } from "./batches";
import { REST_SOURCE, snapshotCount } from "./snapshot";
import { FETCH_PAGE, WooApiError, apiBase, fetchWooList } from "./woo-rest-fetch";
import { orderUnit, productUnit } from "./woo-rest";
import type { WooRestOrder, WooRestProduct, WooRestVariation } from "./woo-rest";
import type { ParsedUnit } from "./types";

/**
 * Pulls a live WooCommerce shop into a snapshot, one page per press.
 *
 * The fetch is a phase of the batch rather than a single request, for the same
 * reason the commit is: a shop of 5,000 products is some hundreds of requests
 * to somebody else's WordPress, and an import that depends on one HTTP request
 * surviving all of them is an import that cannot finish. Each call takes the
 * next page, appends it to the snapshot and returns where it got to; the screen
 * loops, and a stopped loop resumes from the line count.
 *
 * From the snapshot onwards, a connected import IS an uploaded import: the
 * preview, the chunked commit, the image pass, the ledger, the report and the
 * re-run guard are all the same code.
 */

/**
 * shortcut: a connected import stops at 10,000 products or orders, because
 * every chunk re-reads and re-parses the whole snapshot -- the same cost the
 * CSV path pays, where the 25MB upload cap puts the ceiling at roughly 5,000.
 * Raising it means streaming the snapshot per chunk instead of parsing it.
 */
const MAX_UNITS = 10_000;

/**
 * shortcut: 100 variations per product, which is one page and far past what a
 * real product has (a 5x5x4 matrix is 100). A product with more is refused by
 * name rather than imported with some of its variants missing.
 */
const VARIATION_PAGE = 100;

export async function createRestBatch(input: {
  kind: ImportKind;
  storeUrl: string;
  startedById: string;
}): Promise<string> {
  const storagePath = await createImportSnapshot();

  const batch = await prisma.importBatch.create({
    data: {
      kind: input.kind,
      source: REST_SOURCE,
      // The origin, not the whole URL: this string is the label on every
      // screen and in the history list, and it is also what the resume form
      // puts back in the address field -- so it keeps the scheme. Dropping
      // that made a resumed import retry an http shop over https.
      filename: apiBase(input.storeUrl).origin,
      storagePath,
      status: "FETCHING",
      startedById: input.startedById,
    },
    select: { id: true },
  });

  return batch.id;
}

async function variationsOf(
  connection: Parameters<typeof fetchWooList>[0],
  product: WooRestProduct,
): Promise<{ variations: WooRestVariation[]; tooMany: boolean }> {
  if (product.id === undefined) return { variations: [], tooMany: false };

  const { items, total } = await fetchWooList(
    connection,
    `products/${product.id}/variations`,
    { per_page: String(VARIATION_PAGE), orderby: "id", order: "asc" },
  );

  return {
    variations: items as WooRestVariation[],
    tooMany: total > VARIATION_PAGE || items.length > VARIATION_PAGE,
  };
}

export async function runFetchChunk(
  batchId: string,
  connection: { storeUrl: string; consumerKey: string; consumerSecret: string },
): Promise<ChunkProgress> {
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch) throw new ImportError("That import no longer exists.");
  if (!batch.storagePath) {
    throw new ImportError("The saved copy of that shop has been cleared. Start a new import.");
  }

  const idle: ChunkProgress = {
    done: batch.doneRows,
    total: batch.totalRows,
    finished: true,
    status: batch.status,
    created: 0,
    updated: 0,
    skipped: 0,
    failed: 0,
  };

  // Anything but FETCHING means somebody else finished, stopped, or is already
  // past this phase -- a second tab's loop, usually. Answering "finished"
  // stops that loop instead of fetching the shop twice.
  if (batch.status !== "FETCHING") return idle;

  const done = await snapshotCount(batch.storagePath);
  const isProducts = batch.kind === "products";

  const page = await fetchWooList(connection, isProducts ? "products" : "orders", {
    per_page: String(FETCH_PAGE),
    offset: String(done),
    orderby: "id",
    order: "asc",
    // Drafts and private products come too: the owner is moving a shop, not
    // only its shop window, and everything lands as a draft here anyway.
    status: "any",
  });

  const lines: string[] = [];
  let position = done;

  for (const item of page.items) {
    position += 1;

    if (isProducts) {
      const product = item as WooRestProduct;
      let unit: ParsedUnit<unknown>;

      if ((product.type ?? "").toLowerCase() === "variable") {
        const { variations, tooMany } = await variationsOf(connection, product);
        unit = tooMany
          ? {
              rowNumber: position,
              sourceRef: String(product.id ?? position),
              data: null,
              error: `"${product.name ?? "This product"}" has more than ${VARIATION_PAGE} variations, which is more than this importer reads in one go.`,
            }
          : productUnit(product, variations, position);
      } else {
        unit = productUnit(product, [], position);
      }

      lines.push(JSON.stringify(unit));
      continue;
    }

    lines.push(JSON.stringify(orderUnit(item as WooRestOrder, position)));
  }

  await appendImportLines(batch.storagePath, lines);

  const fetched = done + page.items.length;
  // A short page is the end of the collection. X-WP-Total is the other
  // signal, and the one a plugin that strips headers takes away -- so either
  // is enough to stop, and neither is required.
  const atEnd =
    page.items.length === 0 ||
    page.items.length < FETCH_PAGE ||
    (page.total >= 0 && fetched >= page.total) ||
    fetched >= MAX_UNITS;

  const capped = fetched >= MAX_UNITS && !(page.total >= 0 && fetched >= page.total);

  await prisma.importBatch.update({
    where: { id: batchId },
    data: {
      // Their count while fetching, so the bar has an end to aim at; the
      // preview replaces it with the count that will actually be written.
      totalRows: page.total >= 0 ? Math.min(page.total, MAX_UNITS) : fetched,
      doneRows: fetched,
      ...(atEnd ? { status: "PENDING" } : {}),
    },
  });

  if (capped) {
    throw new WooApiError(
      `This shop has more than ${MAX_UNITS.toLocaleString()} ${isProducts ? "products" : "orders"}. The first ${MAX_UNITS.toLocaleString()} have been read and can be imported; the rest need the CSV route.`,
    );
  }

  return {
    done: fetched,
    total: page.total >= 0 ? Math.min(page.total, MAX_UNITS) : fetched,
    finished: atEnd,
    status: atEnd ? "PENDING" : "FETCHING",
    created: 0,
    updated: 0,
    skipped: 0,
    failed: 0,
  };
}
