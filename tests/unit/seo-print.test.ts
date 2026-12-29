import test from "node:test";
import assert from "node:assert/strict";
import { productCardJsonLd, productJsonLd, SEO_DEFAULTS } from "../../src/lib/seo.ts";
import { SETTING_DEFAULTS } from "../../src/lib/settings.ts";
import type { ProductCard, ProductDetail } from "../../src/lib/catalog.ts";

/**
 * A printed product is unlike the stock the markup was written for in three
 * ways at once: it has no photo, it never sells out, and it cannot be bought
 * one at a time. Each of those is a way to publish a false or empty property.
 */

const flyers = {
  slug: "flyers",
  name: "Flyers",
  shortDesc: "Flyers and leaflets.",
  description: null,
  seoDesc: null,
  minPriceMinor: 500,
  maxPriceMinor: 1800,
  totalStock: 0,
  trackInventory: false,
  minOrderQty: 100,
  ratingAverage: null,
  ratingCount: 0,
  categoryName: "Marketing & Business Printing",
  brandName: null,
  imagePath: null,
  images: [],
  variants: [
    { sku: "FLYERS-A6", priceMinor: 500, stock: 0 },
    { sku: "FLYERS-A4", priceMinor: 1800, stock: 0 },
  ],
};

type Offer = { availability: string; eligibleQuantity?: { minValue: number } };

test("a made-to-order product with a minimum is in stock, from that minimum", () => {
  const node = productJsonLd(
    flyers as unknown as ProductDetail,
    SETTING_DEFAULTS,
    SEO_DEFAULTS,
  );
  const offer = node["offers"] as Offer;

  // Zero stock on a product that is printed to order is not "out of stock".
  assert.equal(offer.availability, "https://schema.org/InStock");
  assert.equal(offer.eligibleQuantity?.minValue, 100);
  // No photo means no `image`, not an empty one.
  assert.equal("image" in node, false);
});

test("the listing card says the same, and a product with no minimum says nothing", () => {
  const card = productCardJsonLd(flyers as unknown as ProductCard, SETTING_DEFAULTS);
  assert.equal((card["offers"] as Offer).eligibleQuantity?.minValue, 100);

  const single = productCardJsonLd(
    { ...flyers, minOrderQty: 1 } as unknown as ProductCard,
    SETTING_DEFAULTS,
  );
  assert.equal("eligibleQuantity" in (single["offers"] as Offer), false);
});
