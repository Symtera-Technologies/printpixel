import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import {
  artworkProblem,
  clampQty,
  variantFor,
} from "../../src/components/store/customizer/logic.ts";
import { DRAWINGS } from "../../src/components/store/mockups/drawings.tsx";
import { toneOf } from "../../src/components/store/mockups/tone.ts";
import { ARTWORK_MAX_BYTES } from "../../src/lib/artwork-rules.ts";
import { COLOR_HEX, MOCKUPS } from "../../src/lib/mockups.ts";

/**
 * The customiser's own arithmetic. The cart re-checks everything on the
 * server; these are about the shopper being told the truth before that.
 */

const variants = [
  { id: "s-white", stock: 5, selection: { size: "s", colour: "white" } },
  { id: "s-navy", stock: 0, selection: { size: "s", colour: "navy" } },
  { id: "l-white", stock: 5, selection: { size: "l", colour: "white" } },
];

test("changing one option keeps the others", () => {
  const picked = variantFor(variants, ["size", "colour"], variants[0].selection, "size", "l");
  assert.equal(picked?.id, "l-white");
});

test("a combination that was never made is null, a sold-out one is not", () => {
  const current = variants[2].selection;
  assert.equal(variantFor(variants, ["size", "colour"], current, "colour", "navy"), null);
  assert.equal(
    variantFor(variants, ["size", "colour"], variants[0].selection, "colour", "navy")?.id,
    "s-navy",
  );
});

test("quantity is held between the minimum order and the ceiling", () => {
  assert.equal(clampQty(3, 10, 500), 10);
  assert.equal(clampQty(9999, 10, 500), 500);
  assert.equal(clampQty(12.9, 10, 500), 12);
  assert.equal(clampQty(Number.NaN, 10, 500), 10);
});

test("artwork is refused by type and by size, with the reason", () => {
  assert.equal(artworkProblem({ type: "image/png", size: 1024 }), null);
  assert.match(artworkProblem({ type: "image/svg+xml", size: 1024 }) ?? "", /PNG, JPEG or WebP/);
  assert.match(
    artworkProblem({ type: "image/jpeg", size: ARTWORK_MAX_BYTES + 1 }) ?? "",
    /limit is 15 MB/,
  );
});

test("ink multiplies into a pale product and sits on top of a dark one", () => {
  assert.equal(toneOf(null).blend, "multiply");
  assert.equal(toneOf("#141414").blend, "normal");
  assert.equal(toneOf("#141414").dark, true);
  // Not a colour: drawn as paper rather than handed to the SVG as it came.
  assert.equal(toneOf("red").fill, "#f4f4f0");
});

test("a photographed product is its own photograph in a colour it was shot in, and the pale one otherwise", () => {
  // Which of navy and black each product was photographed in; every other colour is tinted.
  const shotIn: Record<string, string[]> = {
    tshirt: ["navy", "black"],
    polo: ["navy", "black"],
    hoodie: ["navy", "black"],
    cap: ["black"],
    mug: [],
    bottle: ["black"],
    pen: ["black"],
  };
  for (const [mockup, own] of Object.entries(shotIn)) {
    for (const { key: side } of MOCKUPS[mockup as keyof typeof MOCKUPS].sides) {
      for (const name of ["navy", "black", "red"]) {
        const { photo } = DRAWINGS[mockup as keyof typeof MOCKUPS](toneOf(COLOR_HEX[name]), side);
        assert.ok(photo, mockup);
        const taken = own.includes(name);
        assert.equal(photo.href, `/brand/mockups/${mockup}-${taken ? `${name}-` : ""}${side}.webp`);
        assert.equal(Boolean(photo.gain), taken, photo.href);
        assert.ok(photo.w > 0 && photo.x + photo.w <= 1000 && photo.y + photo.h <= 1000, photo.href);
        assert.ok(existsSync(`public${photo.href}`), photo.href);
      }
    }
  }
  // A side the mockup does not have is shown as its first, not as a broken image.
  assert.equal(DRAWINGS.cap(toneOf(null), "inside").photo?.href, "/brand/mockups/cap-front.webp");
});
