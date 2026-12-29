import test from "node:test";
import assert from "node:assert/strict";
import {
  HERO_SIZES,
  HERO_SIZE_OPTIONS,
  heroContentClass,
  heroFrameClass,
  heroNaturalRatio,
  heroViewportClass,
  isNaturalSize,
  type HeroSize,
} from "../../src/lib/hero-size.ts";

/**
 * The banner's shape, which is the one piece of the storefront whose job is to
 * NOT alter the artwork. A fixed ratio plus `object-cover` is how the hero
 * silently ate 170px off each side of a 1810x550 banner; "Match the image"
 * exists so that cannot happen, and these tests are mostly about the ways it
 * could quietly start happening again.
 */

// The real banner from the shop, and the shape of the frame it was cropped by.
const REAL_BANNER = { imageWidth: 1810, imageHeight: 550 };

test("a wide banner's own shape is honoured exactly", () => {
  const ratio = heroNaturalRatio(REAL_BANNER);

  assert.equal(ratio, `${1810 / 550}`);
  // The number a browser is handed must be the artwork's, to full precision --
  // rounding to 3/1 would reintroduce a crop of a few pixels.
  assert.equal(Number(ratio), 3.290909090909091);
});

test("a natural shape carries no ratio class of its own", () => {
  // A leftover aspect-* class would win over the inline style on some
  // browsers and quietly restore the crop.
  for (const size of ["natural", "natural-full"] as const) {
    const className = heroViewportClass(size);
    assert.ok(!/aspect-/.test(className), `${size} leaked an aspect class`);
    // A min-height floor would stretch the box past the ratio and crop too.
    assert.ok(!/min-h-/.test(className), `${size} leaked a min-height`);
  }
});

test("every preset shape still pins a ratio", () => {
  for (const size of HERO_SIZES.filter((s) => !isNaturalSize(s))) {
    assert.match(heroViewportClass(size), /aspect-\d+\/\d+/, size);
  }
});

test("a square or portrait image is clamped rather than owning the page", () => {
  // Nobody should be able to make the hero 2000px tall by uploading a photo.
  assert.equal(heroNaturalRatio({ imageWidth: 800, imageHeight: 800 }), "2");
  assert.equal(heroNaturalRatio({ imageWidth: 600, imageHeight: 900 }), "2");
  // A ratio already wider than the clamp is left alone.
  assert.equal(heroNaturalRatio({ imageWidth: 2400, imageHeight: 800 }), "3");
});

test("an unmeasurable image yields no ratio, so the caller can fall back", () => {
  assert.equal(heroNaturalRatio(undefined), null);
  assert.equal(heroNaturalRatio({ imageWidth: null, imageHeight: null }), null);
  // A slide uploaded before the size was recorded has a path but no numbers.
  assert.equal(heroNaturalRatio({ imageWidth: 1810, imageHeight: null }), null);
  assert.equal(heroNaturalRatio({ imageWidth: null, imageHeight: 550 }), null);
  // Zero would be a division by zero on one axis and an infinite box on the
  // other; it is data, not a crash.
  assert.equal(heroNaturalRatio({ imageWidth: 0, imageHeight: 550 }), null);
  assert.equal(heroNaturalRatio({ imageWidth: 1810, imageHeight: 0 }), null);
  assert.equal(heroNaturalRatio({ imageWidth: -10, imageHeight: 550 }), null);
});

test("full-width shapes bleed and the rest stay in the column", () => {
  for (const size of ["full", "natural-full"] as const) {
    assert.match(heroFrameClass(size), /full-bleed/, size);
    // A rounded corner against the edge of the screen is a seam.
    assert.ok(!/rounded/.test(heroFrameClass(size)), size);
    // Copy still lines up with the nav and the product grid.
    assert.match(heroContentClass(size), /max-w-6xl/, size);
  }

  for (const size of ["natural", "small", "medium", "large"] as const) {
    assert.ok(!/full-bleed/.test(heroFrameClass(size)), size);
    assert.match(heroFrameClass(size), /rounded-3xl/, size);
  }
});

test("every shape is offered to the admin, and every offer is a real shape", () => {
  const offered = HERO_SIZE_OPTIONS.map((option) => option.key);

  // A shape missing from the picker is unreachable; one in the picker that is
  // not a real shape stores a value the storefront will refuse.
  assert.deepEqual([...offered].sort(), [...HERO_SIZES].sort());

  for (const option of HERO_SIZE_OPTIONS) {
    assert.ok(option.label.length > 0, option.key);
    assert.ok(option.hint.length > 0, option.key);
  }
});

test("a shape the database does not recognise is not silently accepted", () => {
  // getHomeContent() validates against HERO_SIZES; this guards the list it
  // checks against, which is what makes that check meaningful.
  const sizes: readonly string[] = HERO_SIZES;
  assert.ok(!sizes.includes("natural-fullwidth"));
  assert.ok(!sizes.includes("Natural"));
  assert.ok(!sizes.includes(""));
});

test("isNaturalSize names exactly the two measured shapes", () => {
  const natural = HERO_SIZES.filter((size: HeroSize) => isNaturalSize(size));
  assert.deepEqual(natural, ["natural", "natural-full"]);
});
