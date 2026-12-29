import "server-only";
import { prisma } from "./prisma";
import { syncProductRollup } from "./rollup";
import { slugify } from "./slug";

/**
 * Keeps a product's variants in step with its option axes.
 *
 * The variant set is the cartesian product of the option values. After any
 * change to options or their values, call this: it creates the combinations
 * that are missing, drops the ones that no longer exist, and rewrites every
 * label so renaming a value does not leave stale text behind.
 *
 * Dropping a variant is safe even when it has been ordered: OrderItem holds its
 * own name/SKU/price snapshot and its variantId is ON DELETE SET NULL, so order
 * history keeps reading correctly. CartItem cascades, which is intended -- a
 * combination that no longer exists must not stay in someone's basket.
 */

type ExistingVariant = {
  id: string;
  priceMinor: number;
  compareAtMinor: number | null;
  stock: number;
  lowStockAt: number;
  optionValues: { optionValueId: string }[];
};

/** Stable identity for a combination, independent of option ordering. */
function comboKey(optionValueIds: string[]): string {
  return [...optionValueIds].sort().join("|");
}

async function uniqueSku(base: string, taken: Set<string>): Promise<string> {
  const root = (slugify(base) || "sku").toUpperCase();
  let candidate = root;
  let suffix = 2;

  while (
    taken.has(candidate) ||
    (await prisma.productVariant.findUnique({
      where: { sku: candidate },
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

export async function syncVariantsForProduct(
  productId: string,
): Promise<{ created: number; removed: number }> {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: {
      slug: true,
      options: {
        orderBy: { position: "asc" },
        select: {
          name: true,
          values: {
            orderBy: { position: "asc" },
            select: { id: true, value: true },
          },
        },
      },
      variants: {
        orderBy: { position: "asc" },
        select: {
          id: true,
          priceMinor: true,
          compareAtMinor: true,
          stock: true,
          lowStockAt: true,
          optionValues: { select: { optionValueId: true } },
        },
      },
    },
  });

  if (!product) return { created: 0, removed: 0 };

  const existing: ExistingVariant[] = product.variants;

  // New variants inherit price and thresholds from an existing one, so adding a
  // size to a priced product does not silently create a free variant.
  const template = existing[0];
  const templatePrice = template?.priceMinor ?? 0;
  const templateCompareAt = template?.compareAtMinor ?? null;
  const templateLowStockAt = template?.lowStockAt ?? 3;

  // Options with no values at all are ignored: an empty axis would wipe the
  // cartesian product and delete every variant.
  const axes = product.options.filter((option) => option.values.length > 0);

  // --- no options: collapse to exactly one "Default" variant
  if (axes.length === 0) {
    const [keep, ...surplus] = existing;

    if (!keep) {
      await prisma.productVariant.create({
        data: {
          productId,
          sku: await uniqueSku(product.slug, new Set()),
          label: "Default",
          priceMinor: templatePrice,
          compareAtMinor: templateCompareAt,
          stock: 0,
          lowStockAt: templateLowStockAt,
          position: 0,
        },
      });
      await syncProductRollup(prisma, productId);
      return { created: 1, removed: 0 };
    }

    if (surplus.length > 0) {
      await prisma.productVariant.deleteMany({
        where: { id: { in: surplus.map((variant) => variant.id) } },
      });
    }
    await prisma.productVariant.update({
      where: { id: keep.id },
      data: { label: "Default", position: 0 },
    });
    await prisma.variantOptionValue.deleteMany({
      where: { variantId: keep.id },
    });

    await syncProductRollup(prisma, productId);
    return { created: 0, removed: surplus.length };
  }

  // --- build the desired combinations, preserving axis order for labels
  type Combo = { ids: string[]; labels: string[] };
  let combos: Combo[] = [{ ids: [], labels: [] }];
  for (const axis of axes) {
    combos = combos.flatMap((combo) =>
      axis.values.map((value) => ({
        ids: [...combo.ids, value.id],
        labels: [...combo.labels, value.value],
      })),
    );
  }

  /**
   * Several existing variants can collapse onto the same key. Deleting an
   * option cascades its ProductOptionValue rows, which removes that axis from
   * every variant's links -- so "S / Red" and "S / Blue" both end up keyed as
   * just "S". We therefore index every candidate per key, claim one each, and
   * delete whatever is left unclaimed. Candidates are ordered by stock so the
   * survivor is the one carrying the most inventory.
   */
  const candidatesByKey = new Map<string, ExistingVariant[]>();
  for (const variant of existing) {
    const key = comboKey(variant.optionValues.map((link) => link.optionValueId));
    const bucket = candidatesByKey.get(key);
    if (bucket) bucket.push(variant);
    else candidatesByKey.set(key, [variant]);
  }
  for (const bucket of candidatesByKey.values()) {
    bucket.sort((a, b) => b.stock - a.stock);
  }

  const claimed = new Set<string>();
  const takenSkus = new Set<string>();
  let created = 0;

  for (const [position, combo] of combos.entries()) {
    const key = comboKey(combo.ids);
    const label = combo.labels.join(" / ");
    const match = candidatesByKey
      .get(key)
      ?.find((variant) => !claimed.has(variant.id));

    if (match) {
      claimed.add(match.id);
      // Keep price and stock; refresh the label and ordering.
      await prisma.productVariant.update({
        where: { id: match.id },
        data: { label, position },
      });
      continue;
    }

    const variant = await prisma.productVariant.create({
      data: {
        productId,
        sku: await uniqueSku(
          [product.slug, ...combo.labels].join("-"),
          takenSkus,
        ),
        label,
        priceMinor: templatePrice,
        compareAtMinor: templateCompareAt,
        stock: 0,
        lowStockAt: templateLowStockAt,
        position,
      },
    });

    await prisma.variantOptionValue.createMany({
      data: combo.ids.map((optionValueId) => ({
        variantId: variant.id,
        optionValueId,
      })),
    });

    created += 1;
  }

  // Anything no combination claimed is stale: either its combination is gone,
  // or it was a duplicate left over from a removed axis.
  const stale = existing.filter((variant) => !claimed.has(variant.id));

  if (stale.length > 0) {
    await prisma.productVariant.deleteMany({
      where: { id: { in: stale.map((variant) => variant.id) } },
    });
  }

  await syncProductRollup(prisma, productId);
  return { created, removed: stale.length };
}
