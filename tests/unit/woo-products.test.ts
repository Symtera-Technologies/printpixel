import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseCsv } from "../../src/lib/csv.ts";
import {
  isWooProductHeader,
  normaliseAttributeValue,
  parseWooProducts,
} from "../../src/lib/import/woo-products.ts";
import type { WooProductDraft } from "../../src/lib/import/types.ts";

function fixture(name: string): string[][] {
  return parseCsv(
    readFileSync(path.join(process.cwd(), "tests", "fixtures", "woo", name), "utf8"),
  );
}

const SIMPLE = fixture("products-simple.csv");
const VARIABLE = fixture("products-variable.csv");

/** A minimal Woo-shaped file, for the value cases a realistic fixture buries. */
function miniCsv(rows: string[][]): string[][] {
  const headers = [
    "ID", "Type", "SKU", "Name", "Published", "Is featured?",
    "In stock?", "Stock", "Low stock amount", "Sale price", "Regular price",
    "Categories", "Images", "Parent",
    "Attribute 1 name", "Attribute 1 value(s)",
  ];
  return [headers, ...rows];
}

function mini(overrides: Record<string, string> = {}): string[][] {
  const base: Record<string, string> = {
    ID: "1", Type: "simple", SKU: "X1", Name: "Thing", Published: "1",
    "Is featured?": "0", "In stock?": "1", Stock: "4", "Low stock amount": "",
    "Sale price": "", "Regular price": "100", Categories: "", Images: "",
    Parent: "", "Attribute 1 name": "", "Attribute 1 value(s)": "",
  };
  const merged = { ...base, ...overrides };
  const headers = miniCsv([])[0];
  return miniCsv([headers.map((header) => merged[header] ?? "")]);
}

/** One simple row named "Large Widget", carrying a given Categories cell. */
function withCategories(categories: string): string[][] {
  return mini({ Categories: categories, Name: "Large Widget" });
}

function onlyUnit(rows: string[][]) {
  const { units } = parseWooProducts(rows);
  assert.equal(units.length, 1, "expected exactly one unit");
  return units[0];
}

function draftNamed(rows: string[][], name: string): WooProductDraft {
  const { units } = parseWooProducts(rows);
  const unit = units.find((candidate) => candidate.data?.name === name);
  assert.ok(unit?.data, `no unit named ${name}`);
  return unit.data;
}

test("isWooProductHeader accepts a real Woo export header", () => {
  assert.equal(isWooProductHeader(SIMPLE[0]), true);
  assert.equal(isWooProductHeader(VARIABLE[0]), true);
});

test("isWooProductHeader rejects a header missing Parent", () => {
  const headers = SIMPLE[0].filter((header) => header !== "Parent");
  assert.equal(isWooProductHeader(headers), false);
});

test("isWooProductHeader rejects an order export header", () => {
  assert.equal(
    isWooProductHeader(["Order Number", "Customer Email", "Order Total"]),
    false,
  );
});

test("a simple product becomes one draft with a single unnamed variant", () => {
  const draft = draftNamed(SIMPLE, "Large Widget");
  assert.equal(draft.options.length, 0);
  assert.equal(draft.variants.length, 1);
  assert.deepEqual(draft.variants[0].optionValues, {});
  assert.equal(draft.variants[0].sku, "WIDGET-L");
});

test("regular price alone becomes priceMinor with no compareAt", () => {
  const draft = draftNamed(SIMPLE, "Large Widget");
  assert.equal(draft.variants[0].priceMinor, 129900);
  assert.equal(draft.variants[0].compareAtMinor, null);
});

test("a sale price becomes priceMinor and regular becomes compareAtMinor", () => {
  const draft = draftNamed(SIMPLE, "Gadget");
  assert.equal(draft.variants[0].priceMinor, 39950);
  assert.equal(draft.variants[0].compareAtMinor, 50000);
});

test("a European decimal comma fails the unit with a readable error", () => {
  const unit = onlyUnit(mini({ "Regular price": "1.299,00" }));
  assert.equal(unit.data, null);
  assert.match(unit.error ?? "", /Regular price/);
  assert.match(unit.error ?? "", /1\.299,00/);
});

test("a comma decimal separator fails the unit instead of multiplying the price", () => {
  // The form a European Excel actually writes, and the one that used to slip
  // through: "1299,00" read as 129900 minor units is 129,900.00 charged for a
  // 1,299.00 product.
  for (const price of ["1299,00", "12,99", "5,5"]) {
    const unit = onlyUnit(mini({ "Regular price": price }));
    assert.equal(unit.data, null, `${price} must not import`);
    assert.match(unit.error ?? "", /Regular price/);
  }
});

test("a thousands separator a human would type is still read correctly", () => {
  const draft = onlyUnit(mini({ "Regular price": "1,299.00" })).data;
  assert.equal(draft?.variants[0].priceMinor, 129900);
});

test("a blank price fails the unit rather than importing as free", () => {
  const unit = onlyUnit(mini({ "Regular price": "", "Sale price": "" }));
  assert.equal(unit.data, null);
  assert.match(unit.error ?? "", /price/i);
});

test("a nested category keeps only its leaf", () => {
  assert.deepEqual(draftNamed(SIMPLE, "Large Widget").categoryNames, ["Audio"]);
});

test("a category name with an escaped comma survives intact", () => {
  assert.deepEqual(draftNamed(SIMPLE, "Gadget").categoryNames, [
    "Places, People",
  ]);
});

test("every category a Woo row names comes across, not just the first", () => {
  // The whole point of the change: a product in three categories on the old
  // site used to arrive in one and go missing from the other two pages.
  const draft = draftNamed(
    withCategories("Skin care > Serums, Immunity, Bestsellers"),
    "Large Widget",
  );

  assert.deepEqual(draft.categoryNames, ["Serums", "Immunity", "Bestsellers"]);
});

test("the first category Woo lists is the main one", () => {
  // Position 0 drives the breadcrumb, so the order is not incidental.
  const draft = draftNamed(withCategories("Immunity, Skin"), "Large Widget");
  assert.equal(draft.categoryNames[0], "Immunity");
});

test("two categories sharing a leaf are imported once", () => {
  // "Health > Skin" and "Beauty > Skin" both flatten to "Skin", and a product
  // cannot be in one category twice -- as a duplicate key it would fail the
  // whole row rather than the category.
  const draft = draftNamed(
    withCategories("Health > Skin, Beauty > Skin, Immunity"),
    "Large Widget",
  );

  assert.deepEqual(draft.categoryNames, ["Skin", "Immunity"]);
});

test("a row with no categories yields none rather than a blank one", () => {
  const draft = draftNamed(withCategories(""), "Large Widget");
  assert.deepEqual(draft.categoryNames, []);
});

test("a blank SKU yields a null sku for the importer to generate", () => {
  assert.equal(draftNamed(SIMPLE, "Mystery Box").variants[0].sku, null);
});

test("low stock amount falls back to 3 when blank", () => {
  assert.equal(draftNamed(SIMPLE, "Gadget").variants[0].lowStockAt, 3);
  assert.equal(draftNamed(SIMPLE, "Large Widget").variants[0].lowStockAt, 2);
});

test("images split into a list in file order", () => {
  assert.deepEqual(draftNamed(SIMPLE, "Gadget").imageUrls, [
    "https://old.example.com/gadget-1.jpg",
    "https://old.example.com/gadget-2.jpg",
  ]);
});

test("Published 0 and -1 both yield published false", () => {
  assert.equal(draftNamed(SIMPLE, "Mystery Box").published, false);
  assert.equal(draftNamed(SIMPLE, "Large Widget").published, true);
  assert.equal(onlyUnit(mini({ Published: "-1" })).data?.published, false);
});

test("a variable product collects its variations even when the parent row is last", () => {
  const { units } = parseWooProducts(VARIABLE);
  assert.equal(units.length, 1);

  const draft = units[0].data;
  assert.ok(draft);
  assert.equal(draft.name, "Cotton T-Shirt");
  assert.equal(draft.variants.length, 4);
  assert.deepEqual(
    draft.options.map((option) => option.name),
    ["Size", "Colour"],
  );
  assert.deepEqual(draft.options[0].values, ["S", "M", "L"]);
  assert.deepEqual(draft.options[1].values, ["Blue", "Red"]);
});

test("the unit's rowNumber is the first file line of the group, not the parent's", () => {
  // The parent is the last data row, but the first variation is line 2.
  assert.equal(parseWooProducts(VARIABLE).units[0].rowNumber, 2);
});

test("a variation referencing its parent by id: resolves", () => {
  const draft = parseWooProducts(VARIABLE).units[0].data;
  assert.deepEqual(
    draft?.variants.map((variant) => variant.sku),
    ["TEE-S-BLUE", "TEE-M-BLUE", "TEE-L-RED", "TEE-M-RED"],
  );
});

test("a variation's own price and stock land on its draft", () => {
  const draft = parseWooProducts(VARIABLE).units[0].data;
  const red = draft?.variants.find((variant) => variant.sku === "TEE-L-RED");
  assert.equal(red?.priceMinor, 110000);
  assert.equal(red?.compareAtMinor, 130000);
  assert.equal(red?.stock, 2);
});

test("normaliseAttributeValue folds case, trims, and strips a pa_ taxonomy prefix", () => {
  assert.equal(normaliseAttributeValue(" Blue "), "blue");
  assert.equal(normaliseAttributeValue("pa_colour-blue"), "blue");
  assert.equal(normaliseAttributeValue("pa_size-extra-large"), "extra-large");
  assert.equal(normaliseAttributeValue("Extra Large"), "extra large");
});

test("a variation whose value is absent from the parent's list fails the unit", () => {
  const rows = [
    miniCsv([])[0],
    ["200", "variable", "TEE", "Tee", "1", "0", "1", "", "", "", "", "", "", "", "Size", "S, M"],
    ["201", "variation", "TEE-S", "Tee S", "1", "0", "1", "2", "", "", "100", "", "", "id:200", "Size", "S"],
    ["202", "variation", "TEE-X", "Tee X", "1", "0", "1", "2", "", "", "100", "", "", "id:200", "Size", "XL"],
  ];
  const unit = onlyUnit(rows);
  assert.equal(unit.data, null);
  assert.match(unit.error ?? "", /XL/);
});

test("a variation whose parent is missing is its own failed unit", () => {
  const rows = [
    miniCsv([])[0],
    ["201", "variation", "ORPHAN", "Orphan", "1", "0", "1", "2", "", "", "100", "", "", "id:999", "Size", "S"],
  ];
  const unit = onlyUnit(rows);
  assert.equal(unit.data, null);
  assert.match(unit.error ?? "", /parent/i);
});

test("an unsupported product type fails the unit naming the type", () => {
  const unit = onlyUnit(mini({ Type: "external" }));
  assert.equal(unit.data, null);
  assert.match(unit.error ?? "", /external/);
});

test("sourceRef is the Woo id when present and the SKU otherwise", () => {
  assert.equal(onlyUnit(mini({ ID: "77", SKU: "ABC" })).sourceRef, "77");
  assert.equal(onlyUnit(mini({ ID: "", SKU: "ABC" })).sourceRef, "ABC");
});

test("dropped columns are reported once, not per row", () => {
  const { droppedColumns } = parseWooProducts(SIMPLE);
  assert.ok(droppedColumns.includes("Tags"));
  assert.ok(droppedColumns.includes("Weight (kg)"));
  assert.ok(droppedColumns.includes("Tax status"));
  assert.equal(
    droppedColumns.filter((column) => column === "Tags").length,
    1,
  );
});

test("a column we drop but the file leaves empty is not reported", () => {
  const { droppedColumns } = parseWooProducts(SIMPLE);
  assert.equal(droppedColumns.includes("Download limit"), false);
});

test("a header-only file yields no units and no error", () => {
  const { units } = parseWooProducts([SIMPLE[0]]);
  assert.deepEqual(units, []);
});

// ------------------------------------------------- descriptions keep their HTML

/** A Woo row with the two description columns, which `mini()` leaves out. */
function withDescriptions(shortDesc: string, description: string): string[][] {
  const headers = [
    "ID", "Type", "SKU", "Name", "Published", "Is featured?",
    "Short description", "Description",
    "In stock?", "Stock", "Regular price", "Parent",
  ];
  return [
    headers,
    ["1", "simple", "X1", "Thing", "1", "0", shortDesc, description, "1", "4", "100", ""],
  ];
}

function describedDraft(shortDesc: string, description: string) {
  const { units } = parseWooProducts(withDescriptions(shortDesc, description));
  assert.equal(units.length, 1);
  assert.ok(units[0].data, units[0].error ?? "no draft");
  return units[0].data;
}

test("a benefits table in a Woo description survives the import", () => {
  // The whole point: this used to be flattened to "Key Benefit How It Helps
  // You Strengthens Nails Biotin helps nail strength" in one paragraph, and
  // the CSV was the only copy of the markup.
  const draft = describedDraft(
    "",
    "<h3>Key Benefits</h3><table><tr><th>Key Benefit</th><th>How It Helps You</th></tr>" +
      "<tr><td>Strengthens Nails</td><td>Biotin helps nail strength.</td></tr></table>",
  );
  assert.match(draft.description ?? "", /<table>/);
  assert.match(draft.description ?? "", /<th>Key Benefit<\/th>/);
  assert.match(draft.description ?? "", /<td>Strengthens Nails<\/td>/);
  assert.match(draft.description ?? "", /<h3>Key Benefits<\/h3>/);
});

test("a short description keeps its markup and is no longer capped at 500", () => {
  const long = `<p>${"word ".repeat(200)}</p><table><tr><td>Biotin</td><td>2500mcg</td></tr></table>`;
  const draft = describedDraft(long, "");
  assert.ok((draft.shortDesc ?? "").length > 500, "should not be truncated to 500");
  assert.match(draft.shortDesc ?? "", /<td>Biotin<\/td>/);
});

test("a script in somebody else's export never reaches the database", () => {
  // The import is the least trusted writer in the shop: this is whatever was
  // in their WordPress, and a hacked WordPress is the normal reason to leave.
  const draft = describedDraft(
    '<p>Hi</p><script>fetch("https://evil.test")</script>',
    '<p onclick="steal()">Buy</p><iframe src="https://evil.test"></iframe>',
  );
  assert.equal((draft.shortDesc ?? "").includes("script"), false);
  assert.equal((draft.shortDesc ?? "").includes("evil.test"), false);
  assert.equal(/on[a-z]+=/i.test(draft.description ?? ""), false);
  assert.equal((draft.description ?? "").includes("iframe"), false);
  assert.match(draft.description ?? "", /Buy/);
});

test("entities in a Woo description are decoded, not left as text", () => {
  const draft = describedDraft("", "<p>Vitamin&nbsp;C &amp; Biotin</p>");
  assert.match(draft.description ?? "", /Vitamin C/);
  assert.equal((draft.description ?? "").includes("&nbsp;"), false);
});

test("a description of only markup with no words yields null, not an empty tag", () => {
  assert.equal(describedDraft("", "<p></p>").description, null);
  assert.equal(describedDraft("", "").shortDesc, null);
});
