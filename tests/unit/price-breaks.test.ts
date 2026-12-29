import assert from "node:assert/strict";
import { test } from "node:test";
import { breakFor, priceAfter } from "@/lib/price-breaks";
import { fieldErrors, PriceBreaksSchema } from "@/lib/validation";

// Deliberately out of order: the table is stored as rows, not as a ladder.
const BREAKS = [
  { minQty: 100, percentOff: 10 },
  { minQty: 50, percentOff: 5 },
  { minQty: 500, percentOff: 20 },
];

test("a quantity earns the highest break it reaches, and none below the first", () => {
  assert.equal(breakFor(49, BREAKS), null);
  assert.equal(breakFor(50, BREAKS)?.percentOff, 5);
  assert.equal(breakFor(99, BREAKS)?.percentOff, 5);
  assert.equal(breakFor(100, BREAKS)?.percentOff, 10);
  assert.equal(breakFor(10_000, BREAKS)?.percentOff, 20);
  assert.equal(breakFor(10_000, []), null);
});

test("a break comes off the unit price, to the nearest minor unit", () => {
  assert.equal(priceAfter(120_000, null), 120_000);
  assert.equal(priceAfter(120_000, { minQty: 50, percentOff: 5 }), 114_000);
  // 3333 less 5% is 3166.35: a price is a whole number of minor units.
  assert.equal(priceAfter(3_333, { minQty: 50, percentOff: 5 }), 3_166);
  assert.equal(priceAfter(0, { minQty: 50, percentOff: 5 }), 0);
});

const errorsFor = (rows: { minQty: string; percentOff: string }[]) => {
  const parsed = PriceBreaksSchema.safeParse(rows);
  return parsed.success ? {} : fieldErrors(parsed.error);
};

test("a break table is saved as numbers", () => {
  const parsed = PriceBreaksSchema.safeParse([
    { minQty: "100", percentOff: "10" },
    { minQty: "50", percentOff: "5" },
  ]);
  assert.ok(parsed.success);
  assert.deepEqual(parsed.data[1], { minQty: 50, percentOff: 5 });
  assert.deepEqual(errorsFor([]), {});
});

test("a break table says which box is wrong", () => {
  assert.deepEqual(errorsFor([{ minQty: "1", percentOff: "5" }]), { "0.minQty": "At least 2" });
  assert.deepEqual(errorsFor([{ minQty: "50", percentOff: "0" }]), { "0.percentOff": "At least 1" });
  assert.deepEqual(errorsFor([{ minQty: "50", percentOff: "95" }]), { "0.percentOff": "At most 90" });
  assert.deepEqual(errorsFor([{ minQty: "fifty", percentOff: "5" }]), { "0.minQty": "Enter a quantity" });
  assert.deepEqual(errorsFor([{ minQty: "50", percentOff: "2.5" }]), { "0.percentOff": "Whole numbers only" });
});

test("ordering more never costs more per unit", () => {
  assert.deepEqual(
    errorsFor([
      { minQty: "50", percentOff: "10" },
      { minQty: "100", percentOff: "10" },
    ]),
    { "1.percentOff": "More than the 10% given at 50" },
  );
  // Whatever order the rows were typed in, the complaint lands on the larger quantity.
  assert.deepEqual(
    errorsFor([
      { minQty: "100", percentOff: "5" },
      { minQty: "50", percentOff: "10" },
    ]),
    { "0.percentOff": "More than the 10% given at 50" },
  );
  assert.deepEqual(
    errorsFor([
      { minQty: "50", percentOff: "5" },
      { minQty: "50", percentOff: "10" },
    ]),
    { "1.minQty": "This quantity is listed twice" },
  );
});
