import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseCsv } from "../../src/lib/csv.ts";
import {
  ORDER_FIELDS,
  missingRequired,
  suggestMapping,
} from "../../src/lib/import/mapping.ts";
import {
  detectItemLayout,
  mapWooStatus,
  parseWooOrders,
} from "../../src/lib/import/woo-orders.ts";

function fixture(name: string): string[][] {
  return parseCsv(
    readFileSync(path.join(process.cwd(), "tests", "fixtures", "woo", name), "utf8"),
  );
}

const ROW_PER_ITEM = fixture("orders-row-per-item.csv");
const NUMBERED = fixture("orders-numbered-columns.csv");

const ROW_MAPPING = suggestMapping(ROW_PER_ITEM[0]);

function unitFor(number: string) {
  const { units } = parseWooOrders(ROW_PER_ITEM, ROW_MAPPING);
  const unit = units.find((candidate) => candidate.sourceRef === number);
  assert.ok(unit, `no unit for ${number}`);
  return unit;
}

// ----------------------------------------------------------------- mapping

test("suggestMapping matches Customer Email to email and Order Number to sourceNumber", () => {
  assert.equal(ROW_MAPPING.email, "Customer Email");
  assert.equal(ROW_MAPPING.sourceNumber, "Order Number");
  assert.equal(ROW_MAPPING.total, "Order Total");
  assert.equal(ROW_MAPPING.placedAt, "Order Date");
  assert.equal(ROW_MAPPING.postalCode, "Shipping Postcode");
});

test("suggestMapping leaves a field unmatched rather than guessing wildly", () => {
  const mapping = suggestMapping(["Widget", "Sprocket", "Order Total"]);
  assert.equal(mapping.email, undefined);
  assert.equal(mapping.sourceNumber, undefined);
  assert.equal(mapping.total, "Order Total");
});

test("suggestMapping never maps two of our fields to the same column", () => {
  const columns = Object.values(ROW_MAPPING);
  assert.equal(new Set(columns).size, columns.length);
});

test("missingRequired names sourceNumber, email and total when unmapped", () => {
  assert.deepEqual(missingRequired({}).sort(), ["email", "sourceNumber", "total"]);
  assert.deepEqual(missingRequired(ROW_MAPPING), []);
});

test("ORDER_FIELDS marks exactly three fields required", () => {
  const required = ORDER_FIELDS.filter((field) => field.required).map((f) => f.key);
  assert.deepEqual(required.sort(), ["email", "sourceNumber", "total"]);
});

// ------------------------------------------------------------- item layout

test("detectItemLayout finds row-per-item from Item SKU", () => {
  assert.equal(detectItemLayout(ROW_PER_ITEM[0]), "row-per-item");
});

test("detectItemLayout finds numbered-columns from Item 1 SKU", () => {
  assert.equal(detectItemLayout(NUMBERED[0]), "numbered-columns");
});

test("detectItemLayout returns none when no item columns are present", () => {
  assert.equal(detectItemLayout(["Order Number", "Customer Email", "Order Total"]), "none");
});

// ------------------------------------------------------------------ status

test("mapWooStatus maps the seven Woo slugs per the spec table", () => {
  assert.deepEqual(mapWooStatus("pending"), {
    status: "PENDING", paymentStatus: "UNPAID", recognised: true,
  });
  assert.deepEqual(mapWooStatus("on-hold"), {
    status: "PENDING", paymentStatus: "UNPAID", recognised: true,
  });
  assert.deepEqual(mapWooStatus("processing"), {
    status: "CONFIRMED", paymentStatus: "PAID", recognised: true,
  });
  assert.deepEqual(mapWooStatus("completed"), {
    status: "DELIVERED", paymentStatus: "PAID", recognised: true,
  });
  assert.deepEqual(mapWooStatus("cancelled"), {
    status: "CANCELLED", paymentStatus: "UNPAID", recognised: true,
  });
  assert.deepEqual(mapWooStatus("failed"), {
    status: "CANCELLED", paymentStatus: "UNPAID", recognised: true,
  });
  assert.deepEqual(mapWooStatus("refunded"), {
    status: "CANCELLED", paymentStatus: "REFUNDED", recognised: true,
  });
});

test("mapWooStatus strips a wc- prefix and folds case", () => {
  assert.deepEqual(mapWooStatus("wc-COMPLETED"), {
    status: "DELIVERED", paymentStatus: "PAID", recognised: true,
  });
});

test("an unrecognised status becomes PENDING/UNPAID with recognised false", () => {
  assert.deepEqual(mapWooStatus("awaiting-pickup"), {
    status: "PENDING", paymentStatus: "UNPAID", recognised: false,
  });
  assert.deepEqual(mapWooStatus(""), {
    status: "PENDING", paymentStatus: "UNPAID", recognised: false,
  });
});

// ------------------------------------------------------------------ orders

test("three rows sharing an order number become one unit with three items", () => {
  const { units } = parseWooOrders(ROW_PER_ITEM, ROW_MAPPING);
  assert.equal(units.length, 3);

  const order = unitFor("1001");
  assert.equal(order.data?.items.length, 3);
  assert.equal(order.rowNumber, 2);
});

test("the order's own fields come from the first row of a group", () => {
  const order = unitFor("1001").data;
  assert.equal(order?.email, "ada@example.com");
  assert.equal(order?.customerName, "Ada Lovelace");
  assert.equal(order?.city, "Lahore");
  assert.equal(order?.totalMinor, 390000);
  assert.equal(order?.subtotalMinor, 370000);
  assert.equal(order?.shippingMinor, 20000);
});

test("items carry sku, name, quantity and a derived unit price", () => {
  const items = unitFor("1001").data?.items ?? [];
  assert.equal(items[0].sku, "WIDGET-L");
  assert.equal(items[0].qty, 1);
  assert.equal(items[0].unitPriceMinor, 129900);
  // 799 for two is 399.50 each.
  assert.equal(items[1].qty, 2);
  assert.equal(items[1].unitPriceMinor, 39950);
});

test("sourceStatus always keeps the original string", () => {
  assert.equal(unitFor("1003").data?.sourceStatus, "awaiting-pickup");
  assert.equal(unitFor("1002").data?.sourceStatus, "wc-completed");
});

test("a recognised status maps and an invented one falls back", () => {
  assert.equal(unitFor("1002").data?.status, "DELIVERED");
  assert.equal(unitFor("1002").data?.paymentStatus, "PAID");
  assert.equal(unitFor("1003").data?.status, "PENDING");
});

test("a total that does not reconcile sets reconcileNote and keeps the stated total", () => {
  const order = unitFor("1003").data;
  // 1000 + 150 - 50 = 1100, but the file says 1500.
  assert.equal(order?.totalMinor, 150000);
  assert.match(order?.reconcileNote ?? "", /1100|11\.00|400|4\.00/);
});

test("an order whose parts add up has no reconcile note", () => {
  assert.equal(unitFor("1001").data?.reconcileNote, null);
});

test("a blank address imports as empty strings rather than failing the unit", () => {
  const order = unitFor("1002").data;
  assert.ok(order);
  assert.equal(order.address1, "");
  assert.equal(order.city, "");
  assert.equal(order.phone, "");
  assert.equal(order.address2, null);
});

test("paymentMethod records the original gateway as text", () => {
  assert.equal(unitFor("1001").data?.paymentMethod, "Imported (stripe)");
});

test("placedAt is parsed as UTC", () => {
  assert.equal(
    unitFor("1001").data?.placedAt.getTime(),
    Date.UTC(2026, 2, 1, 14, 30, 0),
  );
});

test("a missing email fails the unit", () => {
  const rows = [
    ["Order Number", "Customer Email", "Order Total"],
    ["5001", "", "100"],
  ];
  const mapping = { sourceNumber: "Order Number", email: "Customer Email", total: "Order Total" };
  const { units } = parseWooOrders(rows, mapping);
  assert.equal(units[0].data, null);
  assert.match(units[0].error ?? "", /email/i);
});

test("an unreadable total fails the unit", () => {
  const rows = [
    ["Order Number", "Customer Email", "Order Total"],
    ["5002", "x@example.com", "1.299,00"],
  ];
  const mapping = { sourceNumber: "Order Number", email: "Customer Email", total: "Order Total" };
  const { units } = parseWooOrders(rows, mapping);
  assert.equal(units[0].data, null);
  assert.match(units[0].error ?? "", /total/i);
});

test("a numbered-columns file parses order fields with zero items", () => {
  const mapping = suggestMapping(NUMBERED[0]);
  const { units, layout } = parseWooOrders(NUMBERED, mapping);

  assert.equal(layout, "numbered-columns");
  assert.equal(units.length, 1);
  assert.equal(units[0].error, null);
  assert.equal(units[0].data?.items.length, 0);
  assert.equal(units[0].data?.email, "edsger@example.com");
  assert.equal(units[0].data?.totalMinor, 250000);
});
