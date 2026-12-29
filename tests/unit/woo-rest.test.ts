import test from "node:test";
import assert from "node:assert/strict";
import { orderUnit, productUnit } from "../../src/lib/import/woo-rest.ts";
import type { WooRestOrder, WooRestProduct } from "../../src/lib/import/woo-rest.ts";

/**
 * The REST mapper's job is to agree with the CSV reader, so these tests pin
 * the decisions the two sources share -- which price the shopper pays, what a
 * blank stock number means, what a variation whose value is not on its axis
 * does -- plus the handful of things only the API can get wrong.
 */

const SIMPLE: WooRestProduct = {
  id: 44,
  name: "Linen Cushion",
  type: "simple",
  status: "publish",
  sku: "CUSH-1",
  regular_price: "40.00",
  stock_quantity: 7,
  categories: [{ name: "Home" }],
  images: [{ src: "https://old.example.com/cushion.jpg" }],
};

test("a simple product becomes one variant with no option values", () => {
  const unit = productUnit(SIMPLE, [], 1);

  assert.equal(unit.error, null);
  assert.equal(unit.sourceRef, "44");
  assert.equal(unit.rowNumber, 1);
  assert.equal(unit.data?.variants.length, 1);
  assert.deepEqual(unit.data?.variants[0].optionValues, {});
  assert.equal(unit.data?.variants[0].priceMinor, 4000);
  assert.equal(unit.data?.variants[0].compareAtMinor, null);
  assert.equal(unit.data?.variants[0].stock, 7);
  assert.deepEqual(unit.data?.categoryNames, ["Home"]);
  assert.deepEqual(unit.data?.imageUrls, ["https://old.example.com/cushion.jpg"]);
});

test("a sale price is what the shopper pays and the regular price is struck through", () => {
  const unit = productUnit({ ...SIMPLE, sale_price: "30.00" }, [], 1);

  assert.equal(unit.data?.variants[0].priceMinor, 3000);
  assert.equal(unit.data?.variants[0].compareAtMinor, 4000);
});

test("a price the shop cannot read fails the product rather than guessing", () => {
  const unit = productUnit({ ...SIMPLE, regular_price: "1299,00" }, [], 1);

  assert.equal(unit.data, null);
  assert.match(unit.error ?? "", /not a number this shop can read/);
});

test("a product with no price at all fails", () => {
  const unit = productUnit({ ...SIMPLE, regular_price: "" }, [], 1);

  assert.equal(unit.data, null);
  assert.match(unit.error ?? "", /no price/);
});

test("a null stock quantity imports as zero, not as nothing", () => {
  const unit = productUnit({ ...SIMPLE, stock_quantity: null }, [], 1);

  assert.equal(unit.data?.variants[0].stock, 0);
});

test("the default low-stock threshold applies when the shop set none", () => {
  const unit = productUnit({ ...SIMPLE, low_stock_amount: null }, [], 1);

  assert.equal(unit.data?.variants[0].lowStockAt, 3);
});

test("a low-stock amount sent as a string is still read", () => {
  const unit = productUnit({ ...SIMPLE, low_stock_amount: "9" }, [], 1);

  assert.equal(unit.data?.variants[0].lowStockAt, 9);
});

test("a draft product comes across unpublished", () => {
  const unit = productUnit({ ...SIMPLE, status: "draft" }, [], 1);

  assert.equal(unit.data?.published, false);
});

test("an empty description is null rather than leftover markup", () => {
  const unit = productUnit({ ...SIMPLE, description: "<p></p>" }, [], 1);

  assert.equal(unit.data?.description, null);
});

test("a description keeps its markup but loses its scripts", () => {
  const unit = productUnit(
    { ...SIMPLE, description: "<p>Soft</p><script>alert(1)</script>" },
    [],
    1,
  );

  assert.match(unit.data?.description ?? "", /<p>Soft<\/p>/);
  assert.doesNotMatch(unit.data?.description ?? "", /script/);
});

test("two categories with the same name are one category here", () => {
  const unit = productUnit(
    { ...SIMPLE, categories: [{ name: "Skin" }, { name: "Skin" }, { name: "Immunity" }] },
    [],
    1,
  );

  assert.deepEqual(unit.data?.categoryNames, ["Skin", "Immunity"]);
});

test("a product type this shop cannot hold is refused by name", () => {
  const unit = productUnit({ ...SIMPLE, type: "external" }, [], 1);

  assert.equal(unit.data, null);
  assert.match(unit.error ?? "", /"external"/);
});

test("a product with no id falls back to its SKU as the reference", () => {
  const unit = productUnit({ ...SIMPLE, id: undefined }, [], 4);

  assert.equal(unit.sourceRef, "CUSH-1");
});

// ------------------------------------------------------------ variable

const VARIABLE: WooRestProduct = {
  id: 90,
  name: "Merino Hat",
  type: "variable",
  status: "publish",
  attributes: [
    { name: "Size", options: ["S", "M"], variation: true },
    { name: "Material", options: ["Wool"], variation: false },
  ],
  variations: [901, 902],
};

test("only attributes marked for variations become option axes", () => {
  const unit = productUnit(VARIABLE, [
    { id: 901, sku: "HAT-S", regular_price: "25.00", attributes: [{ name: "Size", option: "S" }] },
    { id: 902, sku: "HAT-M", regular_price: "25.00", attributes: [{ name: "Size", option: "M" }] },
  ], 1);

  assert.equal(unit.error, null);
  assert.deepEqual(unit.data?.options, [{ name: "Size", values: ["S", "M"] }]);
  assert.equal(unit.data?.variants.length, 2);
  assert.deepEqual(unit.data?.variants[0].optionValues, { Size: "S" });
});

test("a global taxonomy value matches the plain value its axis lists", () => {
  const unit = productUnit(VARIABLE, [
    {
      id: 901,
      regular_price: "25.00",
      attributes: [{ name: "pa_size", option: "pa_size-s" }],
    },
  ], 1);

  assert.equal(unit.error, null);
  assert.deepEqual(unit.data?.variants[0].optionValues, { Size: "pa_size-s" });
});

test('a variation left as "any size" is refused rather than half-imported', () => {
  const unit = productUnit(VARIABLE, [
    { id: 901, regular_price: "25.00", attributes: [{ name: "Size", option: "" }] },
  ], 1);

  assert.equal(unit.data, null);
  assert.match(unit.error ?? "", /no value for "Size"/);
});

test("a variation value that is not on its axis is refused", () => {
  const unit = productUnit(VARIABLE, [
    { id: 901, regular_price: "25.00", attributes: [{ name: "Size", option: "XXL" }] },
  ], 1);

  assert.equal(unit.data, null);
  assert.match(unit.error ?? "", /not one of the "Size" values/);
});

test("a variable product whose variations never arrived is refused", () => {
  const unit = productUnit(VARIABLE, [], 1);

  assert.equal(unit.data, null);
  assert.match(unit.error ?? "", /no variations/);
});

test("a variable product with no variation attributes is refused", () => {
  const unit = productUnit(
    { ...VARIABLE, attributes: [{ name: "Material", options: ["Wool"], variation: false }] },
    [],
    1,
  );

  assert.equal(unit.data, null);
  assert.match(unit.error ?? "", /no attributes marked for variations/);
});

// --------------------------------------------------------------- orders

const ORDER: WooRestOrder = {
  id: 1200,
  number: "1200",
  status: "processing",
  date_created_gmt: "2026-03-01T14:30:00",
  discount_total: "0.00",
  shipping_total: "5.00",
  total: "45.00",
  payment_method_title: "Cash on delivery",
  billing: {
    first_name: "Ada",
    last_name: "Lovelace",
    email: "ada@example.com",
    phone: "0700 900 123",
    address_1: "12 Billing Row",
    city: "Bath",
    postcode: "BA1 1AA",
    country: "GB",
  },
  line_items: [
    { name: "Linen Cushion", sku: "CUSH-1", quantity: 2, price: 20, subtotal: "40.00" },
  ],
};

test("an order maps its status, its money and its items", () => {
  const unit = orderUnit(ORDER, 1);

  assert.equal(unit.error, null);
  assert.equal(unit.sourceRef, "1200");
  assert.equal(unit.data?.status, "CONFIRMED");
  assert.equal(unit.data?.paymentStatus, "PAID");
  assert.equal(unit.data?.sourceStatus, "processing");
  assert.equal(unit.data?.subtotalMinor, 4000);
  assert.equal(unit.data?.shippingMinor, 500);
  assert.equal(unit.data?.totalMinor, 4500);
  assert.equal(unit.data?.reconcileNote, null);
  assert.equal(unit.data?.customerName, "Ada Lovelace");
  assert.equal(unit.data?.items.length, 1);
  assert.equal(unit.data?.items[0].unitPriceMinor, 2000);
  assert.equal(unit.data?.items[0].qty, 2);
});

test("a gmt date with no zone marker is read as UTC, not as local time", () => {
  const unit = orderUnit(ORDER, 1);

  assert.equal(unit.data?.placedAt.toISOString(), "2026-03-01T14:30:00.000Z");
});

test("a status no table knows lands as pending and keeps what it said", () => {
  const unit = orderUnit({ ...ORDER, status: "awaiting-shipment" }, 1);

  assert.equal(unit.data?.status, "PENDING");
  assert.equal(unit.data?.paymentStatus, "UNPAID");
  assert.equal(unit.data?.sourceStatus, "awaiting-shipment");
});

test("parts that do not add up to the total keep the total and say so", () => {
  const unit = orderUnit({ ...ORDER, total: "48.60" }, 1);

  assert.equal(unit.data?.totalMinor, 4860);
  assert.match(unit.data?.reconcileNote ?? "", /45\.00 but it states a total of 48\.60/);
});

test("an order with no email cannot be imported", () => {
  const unit = orderUnit({ ...ORDER, billing: { ...ORDER.billing, email: "" } }, 1);

  assert.equal(unit.data, null);
  assert.match(unit.error ?? "", /no email address/);
});

test("an order with no total cannot be imported", () => {
  const unit = orderUnit({ ...ORDER, total: "" }, 1);

  assert.equal(unit.data, null);
  assert.match(unit.error ?? "", /no total/);
});

test("the shipping address wins whole when the parcel has one", () => {
  const unit = orderUnit(
    {
      ...ORDER,
      shipping: {
        first_name: "Ada",
        last_name: "Lovelace",
        address_1: "3 Shipping Lane",
        city: "Bristol",
        postcode: "BS1 1AA",
        country: "GB",
      },
    },
    1,
  );

  assert.equal(unit.data?.address1, "3 Shipping Lane");
  assert.equal(unit.data?.city, "Bristol");
  assert.equal(unit.data?.postalCode, "BS1 1AA");
});

test("an empty shipping block falls back to billing whole", () => {
  const unit = orderUnit({ ...ORDER, shipping: { address_1: "", city: "" } }, 1);

  assert.equal(unit.data?.address1, "12 Billing Row");
  assert.equal(unit.data?.city, "Bath");
});

test("an item with no quantity fails the order rather than importing none of it", () => {
  const unit = orderUnit(
    { ...ORDER, line_items: [{ name: "Linen Cushion", quantity: 0, price: 20 }] },
    1,
  );

  assert.equal(unit.data, null);
  assert.match(unit.error ?? "", /quantity of "0"/);
});

test("an order numbered by a plugin keeps that number as its reference", () => {
  const unit = orderUnit({ ...ORDER, number: "INV-2026-0012" }, 1);

  assert.equal(unit.sourceRef, "INV-2026-0012");
  assert.equal(unit.data?.sourceNumber, "INV-2026-0012");
});
