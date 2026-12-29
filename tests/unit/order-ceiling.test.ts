import test from "node:test";
import assert from "node:assert/strict";
import {
  LIMIT_DEFAULTS,
  MAX_STORABLE_MINOR,
  orderLimitMessage,
} from "../../src/lib/limits.ts";

test("an order too large for the money columns is refused even with no shop ceiling", () => {
  const limits = { ...LIMIT_DEFAULTS, maxUnitsPerOrder: 0, maxOrderTotalMinor: 0 };
  assert.equal(orderLimitMessage({ totalQty: 1, totalMinor: MAX_STORABLE_MINOR }, limits), null);
  assert.match(
    orderLimitMessage({ totalQty: 1, totalMinor: MAX_STORABLE_MINOR + 1 }, limits) ?? "",
    /larger than we can take online/,
  );
});
