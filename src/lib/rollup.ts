import type { PrismaClient } from "@/generated/prisma/client";

/**
 * Minimal surface the rollup needs, so this works with both the request-scoped
 * client and an interactive transaction client.
 *
 * Deliberately NOT marked "server-only": the seed script imports it too.
 */
type RollupClient = Pick<PrismaClient, "productVariant" | "product">;

/**
 * Recomputes Product.minPriceMinor / maxPriceMinor / totalStock from the
 * product's active variants.
 *
 * Call this after ANY mutation that touches a variant's price, stock or active
 * flag, inside the same transaction as the mutation. The listing pages read
 * these columns directly instead of aggregating, so if they drift, prices and
 * sold-out badges silently lie.
 */
export async function syncProductRollup(
  client: RollupClient,
  productId: string,
): Promise<void> {
  const variants = await client.productVariant.findMany({
    where: { productId, isActive: true },
    select: { priceMinor: true, stock: true },
  });

  const prices = variants.map((variant) => variant.priceMinor);

  await client.product.update({
    where: { id: productId },
    data: {
      minPriceMinor: prices.length > 0 ? Math.min(...prices) : 0,
      maxPriceMinor: prices.length > 0 ? Math.max(...prices) : 0,
      totalStock: variants.reduce((total, variant) => total + variant.stock, 0),
    },
  });
}
