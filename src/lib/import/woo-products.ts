import { splitWooList, wooLeafCategory } from "../csv";
import { isRichTextEmpty, sanitizeRichText } from "../rich-text";
import { parseImportMinor } from "./money";
import type { ParsedUnit, WooProductDraft, WooVariantDraft } from "./types";

/**
 * Turns the CSV WooCommerce's own exporter produces into product drafts.
 *
 * The file is accepted exactly as Woo writes it -- no mapping step, no
 * editing -- because the person doing this is a shop owner, not a developer,
 * and the one thing we can rely on them to produce is the export their admin
 * already has a button for.
 */

/**
 * The columns that identify a Woo product export. `Parent` is the telling one:
 * plenty of files have a Type and an SKU, but only a product export carries a
 * column whose job is to point a variation at its parent.
 */
const SIGNATURE_HEADERS = ["Type", "SKU", "Regular price", "Parent"];

/** Columns this importer reads. Anything else with content is reported. */
const CONSUMED_HEADERS = new Set([
  "ID",
  "Type",
  "SKU",
  "Name",
  "Published",
  "Is featured?",
  "Short description",
  "Description",
  "In stock?",
  "Stock",
  "Low stock amount",
  "Sale price",
  "Regular price",
  "Categories",
  "Images",
  "Parent",
  "Position",
]);

/** `Attribute 1 name`, `Attribute 2 value(s)`, and the plumbing beside them. */
const ATTRIBUTE_HEADER = /^Attribute (\d+) (name|value\(s\)|default|visible|global)$/;

/** Woo types this store has somewhere to put. */
const SUPPORTED_PARENT_TYPES = new Set(["simple", "variable"]);

/**
 * Ceiling on a stored description, matching ProductInput in lib/validation.
 * Truncating sanitised HTML can cut a tag in half, so the renderer closes
 * what the slice left open -- sanitizeRichText is run again on the way out.
 */
const RICH_TEXT_MAX = 20_000;
export const DEFAULT_LOW_STOCK = 3;

export function isWooProductHeader(headers: string[]): boolean {
  const present = new Set(headers.map((header) => header.trim()));
  return SIGNATURE_HEADERS.every((header) => present.has(header));
}

/**
 * The form two attribute values are compared in.
 *
 * Woo exports the same colour as `Blue`, `blue` and `pa_colour-blue` depending
 * on whether the attribute is local or a global taxonomy, so a variation's
 * value routinely fails to match its parent's list on a straight string
 * compare. Case and whitespace fold; a `pa_<taxonomy>-` prefix is dropped.
 */
export function normaliseAttributeValue(value: string): string {
  const trimmed = value.trim().toLowerCase();
  const taxonomy = /^pa_[a-z0-9_]+?-(.+)$/.exec(trimmed);
  return taxonomy ? taxonomy[1] : trimmed;
}

type Record_ = {
  /** 1-based line in the file. */
  line: number;
  get: (header: string) => string;
};

function makeRecord(headers: string[], row: string[], line: number): Record_ {
  const index = new Map<string, number>();
  headers.forEach((header, position) => {
    const key = header.trim();
    if (!index.has(key)) index.set(key, position);
  });

  return {
    line,
    get(header: string): string {
      const position = index.get(header);
      if (position === undefined) return "";
      return (row[position] ?? "").trim();
    },
  };
}

function isTruthyFlag(value: string): boolean {
  return value === "1" || value.toLowerCase() === "yes";
}

/**
 * Woo tracks stock in two places: a number, and an `In stock?` flag for shops
 * that do not count. A blank number means nobody was counting, and 0 is the
 * honest import either way -- a product that arrives sold out is a visible
 * problem an owner fixes in a minute, where an invented number is not.
 */
export function stockFrom(raw: string): number {
  if (raw.trim() === "") return 0;

  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function stockOf(record: Record_): number {
  return stockFrom(record.get("Stock"));
}

export function lowStockFrom(raw: string, fallback: number): number {
  if (raw.trim() === "") return fallback;

  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function lowStockOf(record: Record_, fallback: number): number {
  return lowStockFrom(record.get("Low stock amount"), fallback);
}

/**
 * A description as this store will hold it, or null for one that only looks
 * like it has content.
 *
 * `isRichTextEmpty`, not `=== ""`: an export is full of `<p></p>` left behind
 * in a field somebody cleared, and that is truthy enough to put an empty
 * Description tab on the product page.
 */
export function richTextOrNull(raw: string): string | null {
  const html = sanitizeRichText(raw).slice(0, RICH_TEXT_MAX);
  return isRichTextEmpty(html) ? null : html;
}

/** One unit's refusal, with the sentence the report will show for it. */
export class RowError extends Error {}

/**
 * Price, which is the one place a wrong guess is worse than a refusal.
 *
 * A sale price is what the shopper pays, so it becomes `priceMinor`, and the
 * regular price moves to `compareAtMinor` -- the struck-through number. Any
 * value `parseImportMinor` will not take stops the unit: a `1299,00` silently read
 * as nothing, or as 1299 minor units, is the failure this importer exists to
 * avoid.
 */
export function priceFrom(
  sale: string,
  regular: string,
): { priceMinor: number; compareAtMinor: number | null } {
  if (sale !== "") {
    const priceMinor = parseImportMinor(sale);
    if (priceMinor === null) {
      throw new RowError(`Sale price "${sale}" is not a number this shop can read.`);
    }

    let compareAtMinor: number | null = null;
    if (regular !== "") {
      compareAtMinor = parseImportMinor(regular);
      if (compareAtMinor === null) {
        throw new RowError(
          `Regular price "${regular}" is not a number this shop can read.`,
        );
      }
    }
    return { priceMinor, compareAtMinor };
  }

  if (regular === "") {
    throw new RowError("This row has no price.");
  }

  const priceMinor = parseImportMinor(regular);
  if (priceMinor === null) {
    throw new RowError(`Regular price "${regular}" is not a number this shop can read.`);
  }
  return { priceMinor, compareAtMinor: null };
}

function priceOf(record: Record_): { priceMinor: number; compareAtMinor: number | null } {
  return priceFrom(record.get("Sale price"), record.get("Regular price"));
}

/** The attribute axes a parent row declares, in file order. */
function optionsOf(parent: Record_): { name: string; values: string[] }[] {
  const options: { name: string; values: string[] }[] = [];

  for (let slot = 1; slot <= 20; slot += 1) {
    const name = parent.get(`Attribute ${slot} name`);
    const values = parent.get(`Attribute ${slot} value(s)`);
    if (name === "" || values === "") continue;

    options.push({ name, values: splitWooList(values) });
  }
  return options;
}

function variantFromRow(
  record: Record_,
  options: { name: string; values: string[] }[],
  lowStockFallback: number,
  slotOf: Map<string, number>,
): WooVariantDraft {
  const optionValues: Record<string, string> = {};

  for (const option of options) {
    const slot = slotOf.get(option.name);
    if (slot === undefined) continue;

    const raw = record.get(`Attribute ${slot} value(s)`);
    if (raw === "") {
      throw new RowError(`This variation has no value for "${option.name}".`);
    }

    const allowed = option.values.map(normaliseAttributeValue);
    if (!allowed.includes(normaliseAttributeValue(raw))) {
      throw new RowError(
        `Variation value "${raw}" is not one of the "${option.name}" values the parent lists (${option.values.join(", ")}).`,
      );
    }
    optionValues[option.name] = raw;
  }

  const sku = record.get("SKU");
  return {
    sku: sku === "" ? null : sku,
    optionValues,
    ...priceOf(record),
    stock: stockOf(record),
    lowStockAt: lowStockOf(record, lowStockFallback),
  };
}

function buildDraft(parent: Record_, variations: Record_[]): WooProductDraft {
  const name = parent.get("Name");
  if (name === "") throw new RowError("This row has no name.");

  const options = optionsOf(parent);
  const slotOf = new Map<string, number>();
  for (let slot = 1; slot <= 20; slot += 1) {
    const attributeName = parent.get(`Attribute ${slot} name`);
    if (attributeName !== "") slotOf.set(attributeName, slot);
  }

  const parentLowStock = lowStockOf(parent, DEFAULT_LOW_STOCK);
  const isVariable = parent.get("Type").trim().toLowerCase() === "variable";

  if (isVariable && variations.length === 0) {
    throw new RowError("This variable product has no variations in the file.");
  }

  const variants = isVariable
    ? variations.map((variation) =>
        variantFromRow(variation, options, parentLowStock, slotOf),
      )
    : [
        {
          sku: parent.get("SKU") === "" ? null : parent.get("SKU"),
          optionValues: {},
          ...priceOf(parent),
          stock: stockOf(parent),
          lowStockAt: parentLowStock,
        },
      ];

  // Kept as HTML, not flattened. A Woo description is a benefits table and a
  // heading -- toPlainText() used to delete the markup and leave the cells
  // run together as one paragraph, which lost the table for good because the
  // CSV is the only copy. sanitizeRichText is the trust boundary: this is
  // somebody else's export, and a Woo database can hold anything.
  const categories = splitWooList(parent.get("Categories"));

  return {
    name,
    shortDesc: richTextOrNull(parent.get("Short description")),
    description: richTextOrNull(parent.get("Description")),
    published: isTruthyFlag(parent.get("Published")),
    isFeatured: isTruthyFlag(parent.get("Is featured?")),
    // Woo allows many categories and so does this store now, so all of them
    // come across. They used to be cut to the first, which is why a product
    // that was in "Skin" and "Immunity" on the old site arrived in one of
    // them and was missing from the other category's page.
    //
    // Deduped because two Woo categories can share a leaf: "Health > Skin"
    // and "Beauty > Skin" both flatten to "Skin", and a product cannot be
    // in the same category twice.
    categoryNames: [
      ...new Set(categories.map(wooLeafCategory).filter((name) => name !== "")),
    ],
    imageUrls: splitWooList(parent.get("Images")),
    options: isVariable ? options : [],
    variants,
  };
}

function sourceRefOf(record: Record_): string {
  const id = record.get("ID");
  if (id !== "") return id;

  const sku = record.get("SKU");
  if (sku !== "") return sku;

  return `line-${record.line}`;
}

export function parseWooProducts(rows: string[][]): {
  units: ParsedUnit<WooProductDraft>[];
  droppedColumns: string[];
} {
  if (rows.length === 0) return { units: [], droppedColumns: [] };

  const headers = rows[0];
  const dataRows = rows.slice(1);
  const records = dataRows.map((row, offset) => makeRecord(headers, row, offset + 2));

  // Two passes, because Woo groups a variable product's rows together but does
  // not promise the parent comes first -- and `Parent` may name an SKU or an
  // `id:123`.
  const parents: Record_[] = [];
  const variationRows: Record_[] = [];

  for (const record of records) {
    if (record.get("Type").trim().toLowerCase() === "variation") {
      variationRows.push(record);
    } else {
      parents.push(record);
    }
  }

  const byKey = new Map<string, Record_>();
  for (const parent of parents) {
    const id = parent.get("ID");
    const sku = parent.get("SKU");
    if (id !== "") byKey.set(`id:${id}`, parent);
    if (sku !== "") byKey.set(`sku:${sku}`, parent);
  }

  const childrenOf = new Map<Record_, Record_[]>();
  const orphans: ParsedUnit<WooProductDraft>[] = [];

  for (const variation of variationRows) {
    const reference = variation.get("Parent");
    const parent = reference.startsWith("id:")
      ? byKey.get(`id:${reference.slice(3).trim()}`)
      : byKey.get(`sku:${reference}`);

    if (!parent) {
      orphans.push({
        rowNumber: variation.line,
        sourceRef: sourceRefOf(variation),
        data: null,
        error: `This variation names a parent (${reference || "blank"}) that is not in the file.`,
      });
      continue;
    }

    const existing = childrenOf.get(parent);
    if (existing) existing.push(variation);
    else childrenOf.set(parent, [variation]);
  }

  const units: ParsedUnit<WooProductDraft>[] = [];

  for (const parent of parents) {
    const variations = childrenOf.get(parent) ?? [];
    // The unit starts at whichever of its lines comes first, which for a
    // variable product whose parent trails its variations is a variation.
    const rowNumber = Math.min(parent.line, ...variations.map((row) => row.line));
    const sourceRef = sourceRefOf(parent);
    const type = parent.get("Type").trim().toLowerCase();

    if (!SUPPORTED_PARENT_TYPES.has(type)) {
      units.push({
        rowNumber,
        sourceRef,
        data: null,
        error: `This shop has nowhere to put a "${type || "blank"}" product.`,
      });
      continue;
    }

    try {
      units.push({ rowNumber, sourceRef, data: buildDraft(parent, variations), error: null });
    } catch (error) {
      units.push({
        rowNumber,
        sourceRef,
        data: null,
        error: error instanceof RowError ? error.message : String(error),
      });
    }
  }

  units.push(...orphans);
  units.sort((left, right) => left.rowNumber - right.rowNumber);

  // Reported once for the batch rather than once per row: a shop with 400
  // products does not need to be told 400 times that it had Tags.
  const droppedColumns = headers.filter((header, position) => {
    const name = header.trim();
    if (CONSUMED_HEADERS.has(name) || ATTRIBUTE_HEADER.test(name)) return false;
    return dataRows.some((row) => (row[position] ?? "").trim() !== "");
  });

  return { units, droppedColumns };
}
