import "server-only";
import { prisma } from "../prisma";
import { uniqueCategorySlug, uniqueProductSlug, slugify } from "../slug";
import { syncProductRollup } from "../rollup";
import { syncVariantsForProduct } from "../variants";
import { normaliseAttributeValue } from "./woo-products";
import {
  bumpCounters,
  claimRows,
  alreadyImported,
  loadBatch,
  optionsOf,
  outstandingRows,
  parseBatchFile,
  progressOf,
  recordOutcome,
  setStatus,
  type ChunkProgress,
  type ImportOptions,
} from "./batches";
import type { ParsedUnit, WooProductDraft, WooVariantDraft } from "./types";

/**
 * Writes one chunk of a product import.
 *
 * Deliberately NOT wrapped in an interactive transaction per row:
 * syncVariantsForProduct() takes no client argument and runs on the module's
 * own prisma, so an outer transaction would hold locks that the inner calls
 * then queue behind -- a deadlock, not a safeguard. Instead a row that fails
 * part-way deletes the product it was building (a brand-new row nothing else
 * references yet, whose options, variants and images all cascade) and records
 * FAILED. The ledger, not the database engine, is what makes this restartable.
 */

const DEFAULT_CHUNK = 25;

function skuRoot(name: string): string {
  return (slugify(name) || "sku").toUpperCase().slice(0, 48);
}

/**
 * A SKU nothing in the database and nothing else in this file is using.
 *
 * `exceptVariantId` is the variant about to be written. Without it a variant
 * whose generated SKU already equals the one the file asked for counts as its
 * own collision, and "GADGET" quietly becomes "GADGET-2" -- which then stops a
 * later file naming SKU GADGET from recognising the product it already made.
 */
async function freeSku(
  desired: string,
  taken: Set<string>,
  exceptVariantId?: string,
): Promise<string> {
  const root = skuRoot(desired);
  let candidate = root;
  let suffix = 2;

  while (
    taken.has(candidate) ||
    (await prisma.productVariant.findFirst({
      where: {
        sku: candidate,
        ...(exceptVariantId ? { NOT: { id: exceptVariantId } } : {}),
      },
      select: { id: true },
    })) !== null
  ) {
    candidate = `${root}-${suffix}`;
    suffix += 1;
    if (suffix > 500) {
      candidate = `${root}-${Date.now()}`;
      break;
    }
  }

  taken.add(candidate);
  return candidate;
}

/** The identity of a variant: its option values, normalised and order-free. */
function comboKey(optionValues: Record<string, string>): string {
  return Object.entries(optionValues)
    .map(([name, value]) => `${name.trim().toLowerCase()}=${normaliseAttributeValue(value)}`)
    .sort()
    .join("|");
}

async function categoryIdFor(name: string): Promise<string> {
  const existing = await prisma.category.findFirst({
    where: { name },
    select: { id: true },
  });
  if (existing) return existing.id;

  const created = await prisma.category.create({
    data: { name, slug: await uniqueCategorySlug(name) },
    select: { id: true },
  });
  return created.id;
}

/**
 * The memberships to write for a draft, creating any category the old site
 * had and this one does not. Sequential rather than Promise.all: two names
 * arriving at once would both find nothing and both create the category.
 */
async function categoryMembershipsFor(
  names: string[],
): Promise<{ categoryId: string; position: number }[]> {
  const memberships: { categoryId: string; position: number }[] = [];

  for (const name of names) {
    const categoryId = await categoryIdFor(name);
    // A second guard against the same category twice: the names are deduped
    // by leaf, but two different leaves can still resolve to one row if the
    // shop already had them under one name.
    if (memberships.some((m) => m.categoryId === categoryId)) continue;
    memberships.push({ categoryId, position: memberships.length });
  }

  return memberships;
}

/** Every SKU the draft names, for the collision check. */
function draftSkus(draft: WooProductDraft): string[] {
  return draft.variants
    .map((variant) => variant.sku)
    .filter((sku): sku is string => sku !== null);
}

type Outcome = { outcome: "CREATED" | "UPDATED" | "SKIPPED"; message: string | null; targetId: string };

/**
 * Rewrites an existing product the file names by SKU.
 *
 * Never touches the slug -- a live URL that search engines and customers'
 * bookmarks already point at -- and never the images, because re-downloading a
 * whole media library to change nothing is the common case.
 *
 * And it never calls syncVariantsForProduct: that function drops combinations
 * that no longer exist, and CartItem cascades from ProductVariant, so an
 * update would empty live shoppers' baskets. Adding an axis to an imported
 * product stays a deliberate action on the product page, where the
 * consequence is visible.
 */
async function updateExistingProduct(
  productId: string,
  draft: WooProductDraft,
  options: ImportOptions,
): Promise<Outcome> {
  await prisma.product.update({
    where: { id: productId },
    data: {
      name: draft.name,
      shortDesc: draft.shortDesc,
      description: draft.description,
      isFeatured: draft.isFeatured,
      // Re-importing a product replaces its categories with what the file
      // says, the same way it replaces the name and the description: the
      // export is the source of truth for a row it contains.
      categories: {
        deleteMany: {},
        create: await categoryMembershipsFor(draft.categoryNames),
      },
      status: draft.published ? options.defaultStatus : "DRAFT",
    },
  });

  let written = 0;
  for (const variant of draft.variants) {
    if (!variant.sku) continue;

    const { count } = await prisma.productVariant.updateMany({
      where: { sku: variant.sku, productId },
      data: {
        priceMinor: variant.priceMinor,
        compareAtMinor: variant.compareAtMinor,
        stock: variant.stock,
        lowStockAt: variant.lowStockAt,
      },
    });
    written += count;
  }

  await syncProductRollup(prisma, productId);

  return {
    outcome: "UPDATED",
    message: `Updated the existing product and ${written} of its variants. Slug and images were left as they were.`,
    targetId: productId,
  };
}

async function createProduct(
  draft: WooProductDraft,
  options: ImportOptions,
): Promise<Outcome> {
  const product = await prisma.product.create({
    data: {
      name: draft.name,
      slug: await uniqueProductSlug(draft.name),
      shortDesc: draft.shortDesc,
      description: draft.description,
      seoTitle: draft.name,
      isFeatured: draft.isFeatured,
      categories: { create: await categoryMembershipsFor(draft.categoryNames) },
      status: draft.published ? options.defaultStatus : "DRAFT",
    },
    select: { id: true },
  });

  try {
    for (const [position, option] of draft.options.entries()) {
      await prisma.productOption.create({
        data: {
          productId: product.id,
          name: option.name,
          position,
          values: {
            create: option.values.map((value, valuePosition) => ({
              value,
              position: valuePosition,
            })),
          },
        },
      });
    }

    // The matrix is built by the one function allowed to build it. For a
    // product with no axes that is a single "Default" variant, which is
    // exactly what a Woo simple product means.
    await syncVariantsForProduct(product.id);

    const generated = await prisma.productVariant.findMany({
      where: { productId: product.id },
      select: {
        id: true,
        optionValues: {
          select: {
            optionValue: { select: { value: true, option: { select: { name: true } } } },
          },
        },
      },
    });

    const byCombo = new Map<string, string>();
    for (const variant of generated) {
      const values: Record<string, string> = {};
      for (const link of variant.optionValues) {
        values[link.optionValue.option.name] = link.optionValue.value;
      }
      byCombo.set(comboKey(values), variant.id);
    }

    const taken = new Set<string>();
    const matched = new Set<string>();
    let highestPrice = 0;

    for (const variant of draft.variants) {
      const variantId = byCombo.get(comboKey(variant.optionValues));
      if (!variantId) {
        // The parser refuses a value the parent never listed, so reaching here
        // means the matrix and the drafts disagree for a reason worth seeing.
        throw new Error(
          `No variant matched the combination ${JSON.stringify(variant.optionValues)}.`,
        );
      }

      matched.add(variantId);
      highestPrice = Math.max(highestPrice, variant.priceMinor);

      await prisma.productVariant.update({
        where: { id: variantId },
        data: {
          sku: variant.sku
            ? await freeSku(variant.sku, taken, variantId)
            : await freeSku(`${draft.name}-${matched.size}`, taken, variantId),
          priceMinor: variant.priceMinor,
          compareAtMinor: variant.compareAtMinor,
          stock: variant.stock,
          lowStockAt: variant.lowStockAt,
          isActive: true,
        },
      });
    }

    // WooCommerce sells a subset of the matrix: a shop with Size(3) x Colour(2)
    // commonly lists four of the six. The two it never sold still have to exist
    // -- the schema's variant set is the cartesian product -- but they are not
    // for sale, and they are priced at the dearest real variant so that
    // switching one on later cannot accidentally give it away.
    const unsold = generated.filter((variant) => !matched.has(variant.id));
    if (unsold.length > 0) {
      await prisma.productVariant.updateMany({
        where: { id: { in: unsold.map((variant) => variant.id) } },
        data: { isActive: false, stock: 0, priceMinor: highestPrice },
      });
    }

    await syncProductRollup(prisma, product.id);

    const note = unsold.length
      ? ` ${unsold.length} combination${unsold.length === 1 ? "" : "s"} the shop never sold ${unsold.length === 1 ? "was" : "were"} created inactive.`
      : "";

    return {
      outcome: "CREATED",
      message: `Created with ${draft.variants.length} variant${draft.variants.length === 1 ? "" : "s"}.${note}`,
      targetId: product.id,
    };
  } catch (error) {
    // Compensating delete: the product is new, nothing references it yet, and
    // its options, values, variants and images all cascade from it.
    await prisma.product.delete({ where: { id: product.id } }).catch(() => undefined);
    throw error;
  }
}

async function importUnit(
  unit: ParsedUnit<WooProductDraft>,
  options: ImportOptions,
): Promise<Outcome | { outcome: "SKIPPED"; message: string; targetId: string | null }> {
  const draft = unit.data;
  if (!draft) throw new Error(unit.error ?? "This row could not be read.");

  const seen = await alreadyImported("products", unit.sourceRef);
  if (seen) {
    return {
      outcome: "SKIPPED",
      message: "This product was imported by an earlier run and still exists.",
      targetId: seen.targetId,
    };
  }

  const skus = draftSkus(draft);
  if (skus.length > 0) {
    const clash = await prisma.productVariant.findFirst({
      where: { sku: { in: skus } },
      select: { sku: true, product: { select: { id: true, name: true } } },
    });

    if (clash) {
      if (!options.updateExisting) {
        return {
          outcome: "SKIPPED",
          message: `SKU ${clash.sku} already belongs to "${clash.product.name}". Turn on "update products that already have this SKU" to overwrite it.`,
          targetId: clash.product.id,
        };
      }
      return updateExistingProduct(clash.product.id, draft, options);
    }
  }

  return createProduct(draft, options);
}

export async function runProductChunk(
  batchId: string,
  limit: number = DEFAULT_CHUNK,
): Promise<ChunkProgress> {
  const batch = await loadBatch(batchId);
  if (batch.kind !== "products") {
    throw new Error("That import is not a product import.");
  }

  const options = optionsOf(batch);
  if (batch.status === "PREVIEWED") await setStatus(batchId, "RUNNING");

  const claimed = await claimRows(batchId, limit);

  if (claimed.length === 0) {
    // Claiming nothing is not the same as there being nothing left. Another
    // tab may hold the remaining rows, and a batch that called itself DONE
    // here would tell the owner their catalogue was imported while part of it
    // was still outstanding. (A claim whose chunk died is handed back by
    // claimRows, so this can only be work genuinely in flight.)
    if (await outstandingRows(batchId)) return progressOf(await loadBatch(batchId));

    const hasImages = options.importImages && batch.imageTotal > 0;
    const finishedBefore = batch.status === "IMAGES" || batch.status === "DONE";

    if (!finishedBefore) {
      await setStatus(batchId, hasImages ? "IMAGES" : "DONE", !hasImages);
    }
    return progressOf(await loadBatch(batchId));
  }

  // Parsed once for the chunk, not once per row: a 20MB file re-read per row
  // would be eighty reads where one will do.
  const parsed = await parseBatchFile(batch);
  if (parsed.kind !== "products") throw new Error("That import is not a product import.");

  const unitByRef = new Map(parsed.units.map((unit) => [unit.sourceRef, unit]));

  for (const row of claimed) {
    const unit = unitByRef.get(row.sourceRef);

    try {
      if (!unit) throw new Error("This row is no longer in the file.");

      const result = await importUnit(unit, options);
      await recordOutcome(row.id, result.outcome, result.message, result.targetId);
      await bumpCounters(batchId, {
        doneRows: 1,
        created: result.outcome === "CREATED" ? 1 : 0,
        updated: result.outcome === "UPDATED" ? 1 : 0,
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

export type { WooVariantDraft };
