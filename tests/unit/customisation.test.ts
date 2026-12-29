import test from "node:test";
import assert from "node:assert/strict";
import { MOCKUP_KEYS } from "../../src/lib/mockups.ts";
import {
  CustomisationSchema,
  PRINT_AREA_LIMIT,
  PRODUCT_QTY_MAX,
  defaultPrintAreas,
  fieldErrors,
  minExceedsMax,
} from "../../src/lib/validation.ts";

const area = (over: Record<string, unknown> = {}) => ({
  id: "",
  side: "front",
  name: "Left chest",
  x: "555",
  y: "285",
  w: "130",
  h: "130",
  ...over,
});

/** The errors a customisation produces, keyed the way the form reads them. */
function errorsOf(input: Record<string, unknown>): Record<string, string> {
  const parsed = CustomisationSchema.safeParse({
    minOrderQty: "1",
    mockup: "tshirt",
    areas: [area()],
    ...input,
  });
  return parsed.success ? {} : fieldErrors(parsed.error);
}

test("accepts a form's strings and hands back numbers", () => {
  const parsed = CustomisationSchema.parse({
    minOrderQty: "10",
    mockup: "tshirt",
    areas: [area({ name: "  Left chest " })],
  });
  assert.equal(parsed.minOrderQty, 10);
  assert.deepEqual(parsed.areas[0], {
    id: "",
    side: "front",
    name: "Left chest",
    x: 555,
    y: 285,
    w: 130,
    h: 130,
  });
});

test("every mockup's own default areas are valid for that mockup", () => {
  for (const mockup of MOCKUP_KEYS) {
    const areas = defaultPrintAreas(mockup);
    assert.ok(areas.length > 0, mockup);
    assert.deepEqual(errorsOf({ mockup, areas }), {}, mockup);
  }
});

test("no mockup means no artwork: null, and no default areas", () => {
  const parsed = CustomisationSchema.parse({
    minOrderQty: "1",
    mockup: "",
    areas: [],
  });
  assert.equal(parsed.mockup, null);
  assert.deepEqual(defaultPrintAreas(null), []);
  assert.deepEqual(defaultPrintAreas("no-such-mockup"), []);
});

test("refuses a mockup that is not in the registry", () => {
  assert.ok(errorsOf({ mockup: "spaceship", areas: [] }).mockup);
  // An inherited property name is not a mockup either.
  assert.ok(errorsOf({ mockup: "constructor", areas: [] }).mockup);
});

test("an area's side has to be a side of the chosen mockup", () => {
  assert.ok(errorsOf({ areas: [area({ side: "wrap" })] })["areas.0.side"]);
  assert.deepEqual(errorsOf({ mockup: "mug", areas: [area({ side: "wrap" })] }), {});
  assert.match(
    errorsOf({ mockup: "", areas: [area()] })["areas.0.side"],
    /Pick a mockup/,
  );
});

test("a rectangle has to sit inside the canvas with a real size", () => {
  assert.ok(errorsOf({ areas: [area({ x: "900", w: "101" })] })["areas.0.w"]);
  assert.ok(errorsOf({ areas: [area({ y: "900", h: "101" })] })["areas.0.h"]);
  assert.deepEqual(errorsOf({ areas: [area({ x: "900", w: "100" })] }), {});
  assert.ok(errorsOf({ areas: [area({ x: "-1" })] })["areas.0.x"]);
  assert.ok(errorsOf({ areas: [area({ w: "0" })] })["areas.0.w"]);
  assert.ok(errorsOf({ areas: [area({ h: "" })] })["areas.0.h"]);
  assert.ok(errorsOf({ areas: [area({ w: "12.5" })] })["areas.0.w"]);
  assert.ok(errorsOf({ areas: [area({ y: "abc" })] })["areas.0.y"]);
});

test("names are one line, present, and unique within a side", () => {
  assert.ok(errorsOf({ areas: [area({ name: "  " })] })["areas.0.name"]);
  assert.ok(errorsOf({ areas: [area({ name: "x".repeat(65) })] })["areas.0.name"]);
  assert.ok(errorsOf({ areas: [area({ name: "Left\nchest" })] })["areas.0.name"]);
  assert.ok(
    errorsOf({ areas: [area(), area({ name: "left CHEST" })] })["areas.1.name"],
  );
  // The same name on the other side is a different choice.
  assert.deepEqual(errorsOf({ areas: [area(), area({ side: "back" })] }), {});
});

test("caps the number of areas", () => {
  const many = Array.from({ length: PRINT_AREA_LIMIT + 1 }, (_, index) =>
    area({ name: `Area ${index}` }),
  );
  assert.ok(errorsOf({ areas: many }).areas);
  assert.deepEqual(errorsOf({ areas: many.slice(1) }), {});
});

test("the minimum is a whole number of at least 1", () => {
  assert.ok(errorsOf({ minOrderQty: "0" }).minOrderQty);
  assert.ok(errorsOf({ minOrderQty: "2.5" }).minOrderQty);
  assert.ok(errorsOf({ minOrderQty: "lots" }).minOrderQty);
  assert.ok(errorsOf({ minOrderQty: String(PRODUCT_QTY_MAX + 1) }).minOrderQty);
  assert.deepEqual(errorsOf({ minOrderQty: String(PRODUCT_QTY_MAX) }), {});
});

test("a minimum may not pass the product's own maximum, and 0 is no maximum", () => {
  assert.equal(minExceedsMax(50, 0), false);
  assert.equal(minExceedsMax(50, 50), false);
  assert.equal(minExceedsMax(51, 50), true);
  assert.equal(minExceedsMax(1, 1), false);
});
