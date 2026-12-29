import test from "node:test";
import assert from "node:assert/strict";
import {
  choosePrints,
  printLabel,
  type PrintAreaRef,
} from "../../src/lib/artwork-rules.ts";
import { lineFloor, settleLineQty } from "../../src/lib/limits.ts";

// A T-shirt: three places on the front, two on the back.
const SHIRT: PrintAreaRef[] = [
  { id: "f-left", side: "front", sideLabel: "Front" },
  { id: "f-centre", side: "front", sideLabel: "Front" },
  { id: "f-full", side: "front", sideLabel: "Front" },
  { id: "b-centre", side: "back", sideLabel: "Back" },
  { id: "b-full", side: "back", sideLabel: "Back" },
];
// A mug: one print position, so nothing to choose.
const MUG: PrintAreaRef[] = [{ id: "wrap", side: "wrap", sideLabel: "Print" }];

test("a minimum of 1, 0 or junk means no minimum", () => {
  assert.equal(lineFloor(1), 1);
  assert.equal(lineFloor(0), 1);
  assert.equal(lineFloor(-5), 1);
  assert.equal(lineFloor(2.5), 1);
  assert.equal(lineFloor(Number.NaN), 1);
  assert.equal(lineFloor(12), 12);
});

test("a quantity below the minimum is refused, not raised", () => {
  const settled = settleLineQty(3, 10, 1000);
  assert.equal(settled.ok, false);
  assert.match(settled.ok ? "" : settled.message, /minimum order .* is 10/);
});

test("the minimum itself, and anything up to the ceiling, is kept as asked", () => {
  assert.deepEqual(settleLineQty(10, 10, 1000), { ok: true, qty: 10 });
  assert.deepEqual(settleLineQty(250, 10, 1000), { ok: true, qty: 250 });
});

test("a quantity above the ceiling is lowered to it", () => {
  assert.deepEqual(settleLineQty(5000, 10, 1000), { ok: true, qty: 1000 });
});

test("a ceiling under the minimum can be satisfied by no quantity", () => {
  const short = settleLineQty(10, 10, 8);
  assert.equal(short.ok, false);
  assert.match(short.ok ? "" : short.message, /runs of 10 or more, and only 8/);

  const none = settleLineQty(1, 1, 0);
  assert.equal(none.ok, false);
});

test("a product with no minimum behaves as it always did", () => {
  assert.deepEqual(settleLineQty(1, lineFloor(1), 20), { ok: true, qty: 1 });
  assert.deepEqual(settleLineQty(50, lineFloor(1), 20), { ok: true, qty: 20 });
});

test("a front and a back print are both taken", () => {
  assert.deepEqual(
    choosePrints(SHIRT, [
      { side: "front", areaId: "f-centre", files: 1 },
      { side: "back", areaId: "b-full", files: 1 },
    ]),
    {
      ok: true,
      prints: [
        { side: "front", areaId: "f-centre" },
        { side: "back", areaId: "b-full" },
      ],
    },
  );
});

test("a side with no file is skipped even if the form named an area for it", () => {
  assert.deepEqual(
    choosePrints(SHIRT, [
      { side: "front", areaId: "f-left", files: 1 },
      { side: "back", areaId: "b-centre", files: 0 },
    ]),
    { ok: true, prints: [{ side: "front", areaId: "f-left" }] },
  );
});

test("a customisable product needs at least one print", () => {
  const none = choosePrints(SHIRT, []);
  assert.equal(none.ok, false);
  assert.equal(none.ok ? "" : none.field, "art.front");

  const emptyInputs = choosePrints(SHIRT, [
    { side: "front", areaId: "f-full", files: 0 },
  ]);
  assert.equal(emptyInputs.ok, false);
});

test("one print per side: two files, or the same side twice, is refused", () => {
  const twoFiles = choosePrints(SHIRT, [
    { side: "front", areaId: "f-full", files: 2 },
  ]);
  assert.equal(twoFiles.ok, false);
  assert.match(twoFiles.ok ? "" : twoFiles.message, /one artwork file per side/);

  const twice = choosePrints(SHIRT, [
    { side: "front", areaId: "f-left", files: 1 },
    { side: "front", areaId: "f-full", files: 1 },
  ]);
  assert.equal(twice.ok, false);
});

test("an area has to belong to the product and to that side", () => {
  // The back's area offered for the front.
  const wrongSide = choosePrints(SHIRT, [
    { side: "front", areaId: "b-full", files: 1 },
  ]);
  assert.equal(wrongSide.ok, false);
  assert.equal(wrongSide.ok ? "" : wrongSide.field, "area.front");

  // Another product's area.
  const foreign = choosePrints(SHIRT, [
    { side: "front", areaId: "wrap", files: 1 },
  ]);
  assert.equal(foreign.ok, false);

  // A side this product is not printed on.
  const noSuchSide = choosePrints(MUG, [
    { side: "back", areaId: "wrap", files: 1 },
  ]);
  assert.equal(noSuchSide.ok, false);
});

test("a side with several areas has to say which one", () => {
  const unnamed = choosePrints(SHIRT, [{ side: "front", areaId: "", files: 1 }]);
  assert.equal(unnamed.ok, false);
  assert.match(unnamed.ok ? "" : unnamed.message, /choose where/);
});

test("a side with a single area does not have to name it", () => {
  assert.deepEqual(choosePrints(MUG, [{ side: "wrap", areaId: "", files: 1 }]), {
    ok: true,
    prints: [{ side: "wrap", areaId: "wrap" }],
  });
});

test("a product sold as it is takes no artwork and needs none", () => {
  assert.deepEqual(choosePrints([], []), { ok: true, prints: [] });

  const sent = choosePrints([], [{ side: "front", areaId: "x", files: 1 }]);
  assert.equal(sent.ok, false);
  assert.match(sent.ok ? "" : sent.message, /takes no artwork/);
});

test("a print is named by its side and placement, without saying the side twice", () => {
  assert.equal(
    printLabel({ sideLabel: "Front", placement: "Centre chest" }),
    "Front, centre chest",
  );
  assert.equal(printLabel({ sideLabel: "Back", placement: "Full back" }), "Full back");
  // A mug has one print position, and its side is only ever called "Print".
  assert.equal(
    printLabel({ sideLabel: "Print", placement: "Front of mug" }),
    "Front of mug",
  );
  assert.equal(
    printLabel({ sideLabel: "Print side", placement: "Full banner" }),
    "Full banner",
  );
});
