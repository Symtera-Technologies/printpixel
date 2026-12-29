/**
 * The order importer's column mapping.
 *
 * WooCommerce core has no order exporter, so order CSVs come from plugins and
 * no two of them agree on a column name. Rather than support a list of
 * plugins, the importer asks the admin to point our fields at their columns
 * once, and remembers the answer.
 *
 * The suggestion below only ever makes an EXACT match against a known alias.
 * A fuzzy match that lands "Order Total" on our `subtotal` is worse than no
 * suggestion at all: the admin would have to notice it was wrong, and the
 * money arrives silently wrong if they do not.
 */

export type OrderField = {
  key: string;
  label: string;
  required: boolean;
  /** Normalised header forms that mean this field. */
  aliases: string[];
};

/** Lowercased with every non-alphanumeric character removed. */
function normaliseHeader(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export const ORDER_FIELDS: readonly OrderField[] = [
  {
    key: "sourceNumber",
    label: "Order number (theirs)",
    required: true,
    aliases: ["ordernumber", "orderid", "orderno", "number", "ordernum"],
  },
  {
    key: "email",
    label: "Email",
    required: true,
    aliases: ["customeremail", "email", "billingemail", "emailaddress", "useremail"],
  },
  {
    key: "customerName",
    label: "Customer name",
    required: false,
    aliases: [
      "customername", "billingname", "shippingname", "customerfullname",
      "billingfullname", "name", "fullname",
    ],
  },
  {
    key: "phone",
    label: "Phone",
    required: false,
    aliases: ["billingphone", "phone", "customerphone", "shippingphone", "telephone"],
  },
  {
    key: "address1",
    label: "Address line 1",
    required: false,
    aliases: [
      "shippingaddress1", "billingaddress1", "address1", "shippingaddressline1",
      "billingaddressline1", "streetaddress", "shippingstreet",
    ],
  },
  {
    key: "address2",
    label: "Address line 2",
    required: false,
    aliases: [
      "shippingaddress2", "billingaddress2", "address2", "shippingaddressline2",
      "billingaddressline2",
    ],
  },
  {
    key: "city",
    label: "City",
    required: false,
    aliases: ["shippingcity", "billingcity", "city", "town", "shippingtown"],
  },
  {
    key: "state",
    label: "State",
    required: false,
    aliases: [
      "shippingstate", "billingstate", "state", "province", "county", "region",
      "shippingprovince",
    ],
  },
  {
    key: "postalCode",
    label: "Postal code",
    required: false,
    aliases: [
      "shippingpostcode", "billingpostcode", "postcode", "postalcode", "zip",
      "zipcode", "shippingzip", "shippingpostalcode",
    ],
  },
  {
    key: "country",
    label: "Country",
    required: false,
    aliases: ["shippingcountry", "billingcountry", "country", "countrycode"],
  },
  {
    key: "subtotal",
    label: "Subtotal",
    required: false,
    aliases: ["ordersubtotal", "subtotal", "cartsubtotal", "itemssubtotal"],
  },
  {
    key: "shipping",
    label: "Shipping",
    required: false,
    aliases: ["ordershipping", "shipping", "shippingtotal", "shippingcost", "shippingamount"],
  },
  {
    key: "discount",
    label: "Discount",
    required: false,
    aliases: ["orderdiscount", "discount", "discounttotal", "discountamount", "couponamount"],
  },
  {
    key: "total",
    label: "Total",
    required: true,
    aliases: ["ordertotal", "total", "grandtotal", "ordertotalamount", "ordergrandtotal"],
  },
  {
    key: "status",
    label: "Status",
    required: false,
    aliases: ["orderstatus", "status"],
  },
  {
    key: "paymentMethod",
    label: "Payment method",
    required: false,
    aliases: [
      "paymentmethod", "paymentmethodtitle", "paymenttype", "gateway",
      "paymentgateway",
    ],
  },
  {
    key: "placedAt",
    label: "Order date",
    required: false,
    aliases: ["orderdate", "datecreated", "orderdatecreated", "placedat", "createdat", "date"],
  },
  {
    key: "itemSku",
    label: "Item SKU",
    required: false,
    aliases: ["itemsku", "sku", "productsku", "lineitemsku"],
  },
  {
    key: "itemName",
    label: "Item name",
    required: false,
    aliases: ["itemname", "productname", "itemtitle", "lineitemname"],
  },
  {
    key: "itemQty",
    label: "Item quantity",
    required: false,
    aliases: ["itemquantity", "itemqty", "quantity", "qty", "lineitemquantity"],
  },
  {
    key: "itemTotal",
    label: "Item total",
    required: false,
    aliases: ["itemtotal", "lineitemtotal", "itemsubtotal", "itemprice", "lineitemprice"],
  },
] as const;

/**
 * A best-effort prefill of the mapping screen: our field key -> their header.
 *
 * A header is claimed by at most one field, first field wins, so a file with
 * both "Order Total" and "Total" cannot land the same column twice.
 */
export function suggestMapping(headers: string[]): Record<string, string> {
  const claimed = new Set<string>();
  const mapping: Record<string, string> = {};

  for (const field of ORDER_FIELDS) {
    const match = headers.find(
      (header) => !claimed.has(header) && field.aliases.includes(normaliseHeader(header)),
    );
    if (match === undefined) continue;

    mapping[field.key] = match;
    claimed.add(match);
  }
  return mapping;
}

/** The required field keys this mapping has not answered. */
export function missingRequired(mapping: Record<string, string>): string[] {
  return ORDER_FIELDS.filter(
    (field) => field.required && !mapping[field.key],
  ).map((field) => field.key);
}
