import {
  DEFAULT_LOW_STOCK,
  RowError,
  lowStockFrom,
  normaliseAttributeValue,
  priceFrom,
  richTextOrNull,
  stockFrom,
} from "./woo-products";
import { mapWooStatus, money, parseUtcDate, reconcileNoteFor } from "./woo-orders";
import { parseImportMinor } from "./money";
import type { ParsedUnit, WooProductDraft, WooVariantDraft } from "./types";
import type { WooOrderDraft, WooOrderItemDraft } from "./woo-orders";

/**
 * Turns WooCommerce's REST API answers into the same drafts the CSV reader
 * produces.
 *
 * Only the shape changes. Every *decision* -- which of two prices the shopper
 * pays, what a blank stock number means, how a description is sanitised, how a
 * status maps, what to do when the parts of an order miss its total -- is
 * imported from the CSV modules rather than written again here. Two sources
 * that each decided for themselves would quietly disagree, and the owner would
 * find out from a customer charged a struck-through price.
 *
 * Pure, like its CSV sibling: the network lives in woo-rest-fetch.ts.
 */

/**
 * The fields this importer reads, out of the ~60 a Woo product carries.
 *
 * Deliberately not the whole schema: a type that only claims what is used
 * cannot be wrong about the rest, and WooCommerce versions differ in what they
 * send. Everything is optional because a plugin can and does omit fields.
 */
export type WooRestProduct = {
  id?: number;
  name?: string;
  type?: string;
  status?: string;
  featured?: boolean;
  sku?: string;
  short_description?: string;
  description?: string;
  regular_price?: string;
  sale_price?: string;
  stock_quantity?: number | null;
  low_stock_amount?: number | string | null;
  categories?: { name?: string }[];
  images?: { src?: string }[];
  attributes?: { name?: string; options?: string[]; variation?: boolean }[];
  variations?: number[];
};

export type WooRestVariation = {
  id?: number;
  sku?: string;
  regular_price?: string;
  sale_price?: string;
  stock_quantity?: number | null;
  low_stock_amount?: number | string | null;
  attributes?: { name?: string; option?: string }[];
};

export type WooRestOrder = {
  id?: number;
  number?: string;
  status?: string;
  currency?: string;
  date_created_gmt?: string;
  date_created?: string;
  discount_total?: string;
  shipping_total?: string;
  total?: string;
  payment_method_title?: string;
  payment_method?: string;
  billing?: WooRestAddress;
  shipping?: WooRestAddress;
  line_items?: {
    name?: string;
    sku?: string;
    quantity?: number;
    price?: number | string;
    subtotal?: string;
  }[];
};

type WooRestAddress = {
  first_name?: string;
  last_name?: string;
  company?: string;
  address_1?: string;
  address_2?: string;
  city?: string;
  state?: string;
  postcode?: string;
  country?: string;
  email?: string;
  phone?: string;
};

/** Woo types this store has somewhere to put, as in woo-products.ts. */
const SUPPORTED_TYPES = new Set(["simple", "variable"]);

/**
 * A number from the API as the shared readers expect it: a string.
 *
 * REST sends `stock_quantity` as a JSON number or null and `regular_price` as
 * a string, so everything is normalised to the string form the CSV readers
 * take. `null` and `undefined` become "", which those readers already treat as
 * "nobody filled this in".
 */
function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value);
}

/**
 * The form two attribute names are compared in.
 *
 * REST answers with an attribute's label ("Size") on the product and usually
 * the same label on its variations -- but not always: an older Woo, or a shop
 * whose attributes were renamed, sends the taxonomy key ("pa_size") on one
 * side and the label on the other. Matching on the raw string there loses
 * every variation of every product in the shop, so the `pa_` prefix folds.
 */
function axisKey(name: string): string {
  return normaliseAttributeValue(name).replace(/^pa_/, "").replace(/[\s_-]+/g, "");
}

function variantFrom(
  variation: WooRestVariation,
  options: { name: string; values: string[] }[],
  lowStockFallback: number,
): WooVariantDraft {
  const optionValues: Record<string, string> = {};
  const given = new Map(
    (variation.attributes ?? []).map((attribute) => [
      axisKey(text(attribute.name)),
      text(attribute.option),
    ]),
  );

  for (const option of options) {
    const raw = given.get(axisKey(option.name)) ?? "";
    // "Any size" is a real Woo variation that matches every value of an axis.
    // This store's matrix has no cell for "any", so the variation cannot be
    // placed and the product is refused rather than half-imported.
    if (raw === "") {
      throw new RowError(`This variation has no value for "${option.name}".`);
    }

    const allowed = option.values.map(normaliseAttributeValue);
    if (!allowed.includes(normaliseAttributeValue(raw))) {
      throw new RowError(
        `Variation value "${raw}" is not one of the "${option.name}" values the product lists (${option.values.join(", ")}).`,
      );
    }
    optionValues[option.name] = raw;
  }

  const sku = text(variation.sku).trim();
  return {
    sku: sku === "" ? null : sku,
    optionValues,
    ...priceFrom(text(variation.sale_price).trim(), text(variation.regular_price).trim()),
    stock: stockFrom(text(variation.stock_quantity)),
    lowStockAt: lowStockFrom(text(variation.low_stock_amount), lowStockFallback),
  };
}

function draftFrom(
  product: WooRestProduct,
  variations: WooRestVariation[],
): WooProductDraft {
  const name = text(product.name).trim();
  if (name === "") throw new RowError("This product has no name.");

  const lowStockFallback = lowStockFrom(text(product.low_stock_amount), DEFAULT_LOW_STOCK);
  const isVariable = text(product.type).toLowerCase() === "variable";

  // Only axes marked "used for variations" are option axes here. A Woo
  // attribute that is merely shown on the page (Material: Oak) has no cell in
  // this store's variant matrix, and treating one as an axis would multiply
  // the matrix by values no variation will ever fill.
  const options = isVariable
    ? (product.attributes ?? [])
        .filter((attribute) => attribute.variation === true)
        .map((attribute) => ({
          name: text(attribute.name).trim(),
          values: (attribute.options ?? []).map((value) => text(value).trim()).filter((value) => value !== ""),
        }))
        .filter((option) => option.name !== "" && option.values.length > 0)
    : [];

  if (isVariable && options.length === 0) {
    throw new RowError("This variable product has no attributes marked for variations.");
  }
  if (isVariable && variations.length === 0) {
    throw new RowError("This variable product has no variations.");
  }

  const variants = isVariable
    ? variations.map((variation) => variantFrom(variation, options, lowStockFallback))
    : [
        {
          sku: text(product.sku).trim() === "" ? null : text(product.sku).trim(),
          optionValues: {},
          ...priceFrom(text(product.sale_price).trim(), text(product.regular_price).trim()),
          stock: stockFrom(text(product.stock_quantity)),
          lowStockAt: lowStockFallback,
        },
      ];

  return {
    name,
    shortDesc: richTextOrNull(text(product.short_description)),
    description: richTextOrNull(text(product.description)),
    published: text(product.status).toLowerCase() === "publish",
    isFeatured: product.featured === true,
    // REST names each category on its own, already a leaf -- there is no
    // "Home > Audio" string to flatten, which is the one place this source is
    // simpler than the CSV. Deduped for the same reason: two Woo categories
    // can share a name, and a product cannot be in one category twice.
    categoryNames: [
      ...new Set(
        (product.categories ?? [])
          .map((category) => text(category.name).trim())
          .filter((category) => category !== ""),
      ),
    ],
    imageUrls: (product.images ?? [])
      .map((image) => text(image.src).trim())
      .filter((src) => src !== ""),
    options,
    variants,
  };
}

/**
 * One product, with the variations fetched for it.
 *
 * `position` is 1-based and is the order the API answered in, which is what
 * the report's "Row" column shows for a connected import -- there is no file
 * and so no line number. `sourceRef` is the Woo product id, exactly as the CSV
 * reader uses its `ID` column, so importing a shop's CSV and then connecting
 * to the same shop recognises what is already here instead of duplicating it.
 */
export function productUnit(
  product: WooRestProduct,
  variations: WooRestVariation[],
  position: number,
): ParsedUnit<WooProductDraft> {
  const sourceRef = product.id !== undefined ? String(product.id) : text(product.sku).trim();
  const unit = {
    rowNumber: position,
    sourceRef: sourceRef === "" ? `item-${position}` : sourceRef,
  };

  const type = text(product.type).toLowerCase();
  if (!SUPPORTED_TYPES.has(type)) {
    return {
      ...unit,
      data: null,
      error: `This shop has nowhere to put a "${type || "blank"}" product.`,
    };
  }

  try {
    return { ...unit, data: draftFrom(product, variations), error: null };
  } catch (error) {
    return {
      ...unit,
      data: null,
      error: error instanceof RowError ? error.message : String(error),
    };
  }
}

function itemFrom(item: NonNullable<WooRestOrder["line_items"]>[number]): WooOrderItemDraft {
  const productName = text(item.name).trim();
  if (productName === "") throw new RowError("An item on this order has no name.");

  const qty = Number.parseInt(text(item.quantity), 10);
  if (!Number.isFinite(qty) || qty < 1) {
    throw new RowError(`"${productName}" has a quantity of "${text(item.quantity)}".`);
  }

  // `price` is Woo's unit price as a JSON number, so the European-comma
  // ambiguity the CSV reader guards against cannot arise -- but it is run
  // through the same parser anyway, because a plugin that sends it as a string
  // must be read by the same rules as a file.
  const unitPriceMinor = parseImportMinor(text(item.price));
  if (unitPriceMinor === null) {
    throw new RowError(
      `The price "${text(item.price)}" on "${productName}" is not a number this shop can read.`,
    );
  }

  const sku = text(item.sku).trim();
  return { sku: sku === "" ? null : sku, productName, qty, unitPriceMinor };
}

function orderDraftFrom(order: WooRestOrder): WooOrderDraft {
  const billing = order.billing ?? {};
  const shipping = order.shipping ?? {};

  const email = text(billing.email).trim();
  if (email === "") throw new RowError("This order has no email address.");

  const items = (order.line_items ?? []).map(itemFrom);

  // The order itself carries no subtotal, so it is the items' own line
  // subtotals (pre-discount) added up, which is what the CSV's mapped
  // "subtotal" column holds too.
  const subtotalMinor = (order.line_items ?? []).reduce((running, item) => {
    const line = parseImportMinor(text(item.subtotal));
    return running + (line ?? 0);
  }, 0);

  const shippingMinor = money(text(order.shipping_total), "shipping", 0);
  const discountMinor = money(text(order.discount_total), "discount", 0);
  const totalMinor = money(text(order.total), "total", null);

  const sourceStatus = text(order.status).trim();
  const mapped = mapWooStatus(sourceStatus);

  // date_created_gmt has no zone marker, so new Date() would read it as local
  // and shift the shop's whole history by the server's offset.
  const rawDate = text(order.date_created_gmt).trim() || text(order.date_created).trim();
  const placedAt = parseUtcDate(rawDate);
  if (rawDate !== "" && placedAt === null) {
    throw new RowError(`The order date "${rawDate}" is not a date this shop can read.`);
  }

  // A shipping address is what the parcel needs, so it wins -- but all of it
  // or none of it. Taking the city from one and the postcode from the other
  // builds an address that was never real, and a Woo order with "ship to
  // billing" ticked sends the shipping block empty.
  const place = text(shipping.address_1).trim() !== "" ? shipping : billing;

  const customerName =
    `${text(billing.first_name).trim()} ${text(billing.last_name).trim()}`.trim() ||
    `${text(shipping.first_name).trim()} ${text(shipping.last_name).trim()}`.trim();

  return {
    sourceNumber: text(order.number).trim() || String(order.id ?? ""),
    email,
    customerName,
    phone: text(billing.phone).trim() || text(shipping.phone).trim(),
    address1: text(place.address_1).trim(),
    address2: text(place.address_2).trim() || null,
    city: text(place.city).trim(),
    state: text(place.state).trim(),
    postalCode: text(place.postcode).trim(),
    country: text(place.country).trim(),
    subtotalMinor,
    shippingMinor,
    discountMinor,
    totalMinor,
    status: mapped.status,
    paymentStatus: mapped.paymentStatus,
    sourceStatus,
    paymentMethod: text(order.payment_method_title).trim() || text(order.payment_method).trim(),
    placedAt: placedAt ?? new Date(),
    items,
    reconcileNote: reconcileNoteFor({
      subtotalMinor,
      shippingMinor,
      discountMinor,
      totalMinor,
    }),
  };
}

export function orderUnit(order: WooRestOrder, position: number): ParsedUnit<WooOrderDraft> {
  const number = text(order.number).trim() || String(order.id ?? "");
  const unit = {
    rowNumber: position,
    sourceRef: number === "" ? `item-${position}` : number,
  };

  try {
    return { ...unit, data: orderDraftFrom(order), error: null };
  } catch (error) {
    return {
      ...unit,
      data: null,
      error: error instanceof RowError ? error.message : String(error),
    };
  }
}
