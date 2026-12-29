import { toMajor } from "../money";
import { parseImportMinor } from "./money";
import type { ParsedUnit } from "./types";

/**
 * Turns an order export -- from whichever plugin the shop happens to use --
 * into order drafts, using the column mapping the admin confirmed.
 *
 * Phase one reads ONE item layout: one CSV row per line item, with the order's
 * own columns repeated on every row of the group. That is what the common free
 * exporters produce. The other two layouts are detected and reported so the
 * admin is told plainly that their orders will import with totals and no
 * product breakdown, rather than silently losing the items.
 */

export type OrderStatusName =
  | "PENDING" | "CONFIRMED" | "PACKED" | "SHIPPED" | "DELIVERED" | "CANCELLED";
export type PaymentStatusName = "UNPAID" | "PAID" | "REFUNDED";

export type ItemLayout = "row-per-item" | "numbered-columns" | "packed" | "none";

export type WooOrderItemDraft = {
  sku: string | null;
  productName: string;
  qty: number;
  unitPriceMinor: number;
};

export type WooOrderDraft = {
  /** Their order number. Ours is minted at write time -- see run-orders. */
  sourceNumber: string;
  email: string;
  customerName: string;
  phone: string;
  address1: string;
  address2: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  subtotalMinor: number;
  shippingMinor: number;
  discountMinor: number;
  totalMinor: number;
  status: OrderStatusName;
  paymentStatus: PaymentStatusName;
  /** Exactly what the file said, kept for the imported event. */
  sourceStatus: string;
  paymentMethod: string;
  placedAt: Date;
  items: WooOrderItemDraft[];
  /** Set when subtotal + shipping - discount does not equal the total. */
  reconcileNote: string | null;
};

const STATUS_TABLE: Record<string, { status: OrderStatusName; paymentStatus: PaymentStatusName }> = {
  pending: { status: "PENDING", paymentStatus: "UNPAID" },
  "on-hold": { status: "PENDING", paymentStatus: "UNPAID" },
  processing: { status: "CONFIRMED", paymentStatus: "PAID" },
  completed: { status: "DELIVERED", paymentStatus: "PAID" },
  cancelled: { status: "CANCELLED", paymentStatus: "UNPAID" },
  failed: { status: "CANCELLED", paymentStatus: "UNPAID" },
  refunded: { status: "CANCELLED", paymentStatus: "REFUNDED" },
};

/**
 * A Woo status slug to ours.
 *
 * An unrecognised value is NOT a failure: the file is explicitly "any CSV",
 * plugins invent statuses, and refusing a real sale over a label would be
 * throwing away the thing we came for. It lands as PENDING/UNPAID and the
 * original string is kept on the order's imported event.
 */
export function mapWooStatus(raw: string): {
  status: OrderStatusName;
  paymentStatus: PaymentStatusName;
  recognised: boolean;
} {
  const slug = raw.trim().toLowerCase().replace(/^wc-/, "");
  const found = STATUS_TABLE[slug];

  if (!found) return { status: "PENDING", paymentStatus: "UNPAID", recognised: false };
  return { ...found, recognised: true };
}

const NUMBERED_ITEM_HEADER = /^item\s*\d+\s*\S/i;
const ROW_ITEM_HEADERS = new Set(["itemsku", "itemname", "itemquantity", "itemqty", "itemtotal"]);

function normaliseHeader(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function detectItemLayout(headers: string[]): ItemLayout {
  // Numbered first: "Item 1 SKU" would also look like an item column.
  if (headers.some((header) => NUMBERED_ITEM_HEADER.test(header.trim()))) {
    return "numbered-columns";
  }
  if (headers.some((header) => ROW_ITEM_HEADERS.has(normaliseHeader(header)))) {
    return "row-per-item";
  }
  return "none";
}

class RowError extends Error {}

/**
 * A date as UTC, whatever separator the exporter used.
 *
 * Deliberately not `new Date(string)`: a bare "2026-03-01 14:30:00" is parsed
 * as LOCAL time by every JS runtime, which would shift every order in the
 * shop's history by the server's offset.
 */
export function parseUtcDate(raw: string): Date | null {
  const value = raw.trim();
  if (value === "") return null;

  const full = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(value);
  if (full) {
    return new Date(
      Date.UTC(
        Number(full[1]), Number(full[2]) - 1, Number(full[3]),
        Number(full[4] ?? 0), Number(full[5] ?? 0), Number(full[6] ?? 0),
      ),
    );
  }

  const slash = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (slash) {
    return new Date(Date.UTC(Number(slash[3]), Number(slash[2]) - 1, Number(slash[1])));
  }

  const epoch = Date.parse(value);
  return Number.isNaN(epoch) ? null : new Date(epoch);
}

/**
 * What to say when the parts of an order do not add up to its total.
 *
 * Tax and fees have nowhere to live in this schema, so the parts may not add
 * up. The stated total is what the customer actually paid, so that is what is
 * kept; the difference is recorded rather than redistributed.
 */
export function reconcileNoteFor(parts: {
  subtotalMinor: number;
  shippingMinor: number;
  discountMinor: number;
  totalMinor: number;
}): string | null {
  const expected = parts.subtotalMinor + parts.shippingMinor - parts.discountMinor;
  if (expected === parts.totalMinor) return null;

  return `The file's parts add up to ${toMajor(expected).toFixed(2)} but it states a total of ${toMajor(parts.totalMinor).toFixed(2)}; the stated total was kept.`;
}

/**
 * One money field of an order, refusing anything it could read wrongly.
 *
 * A null `fallback` makes the field required: that is the total, which is the
 * one number an order cannot be imported without.
 */
export function money(raw: string, label: string, fallback: number | null): number {
  const value = raw.trim();
  if (value === "") {
    if (fallback === null) throw new RowError(`This order has no ${label}.`);
    return fallback;
  }

  const minor = parseImportMinor(value);
  if (minor === null) {
    throw new RowError(`The ${label} "${value}" is not a number this shop can read.`);
  }
  return minor;
}

export function parseWooOrders(
  rows: string[][],
  mapping: Record<string, string>,
): { units: ParsedUnit<WooOrderDraft>[]; layout: ItemLayout } {
  if (rows.length === 0) return { units: [], layout: "none" };

  const headers = rows[0];
  const layout = detectItemLayout(headers);

  const indexOfHeader = new Map<string, number>();
  headers.forEach((header, position) => {
    const key = header.trim();
    if (!indexOfHeader.has(key)) indexOfHeader.set(key, position);
  });

  const field = (row: string[], key: string): string => {
    const header = mapping[key];
    if (!header) return "";

    const position = indexOfHeader.get(header.trim());
    if (position === undefined) return "";

    return (row[position] ?? "").trim();
  };

  // Group by their order number, keeping file order and the first line seen.
  type Group = { sourceNumber: string; rowNumber: number; rows: string[][] };
  const groups: Group[] = [];
  const groupOf = new Map<string, Group>();

  rows.slice(1).forEach((row, offset) => {
    const line = offset + 2;
    const sourceNumber = field(row, "sourceNumber");
    // A blank number cannot be grouped or de-duplicated, so each such row is
    // its own order keyed by where it sat in the file.
    const key = sourceNumber === "" ? `__line_${line}` : sourceNumber;

    const existing = groupOf.get(key);
    if (existing) {
      existing.rows.push(row);
      return;
    }

    const group: Group = { sourceNumber: sourceNumber || `line-${line}`, rowNumber: line, rows: [row] };
    groups.push(group);
    groupOf.set(key, group);
  });

  const units = groups.map<ParsedUnit<WooOrderDraft>>((group) => {
    const first = group.rows[0];

    try {
      const email = field(first, "email");
      if (email === "") throw new RowError("This order has no email address.");

      const subtotalMinor = money(field(first, "subtotal"), "subtotal", 0);
      const shippingMinor = money(field(first, "shipping"), "shipping", 0);
      const discountMinor = money(field(first, "discount"), "discount", 0);
      const totalMinor = money(field(first, "total"), "total", null);

      const reconcileNote = reconcileNoteFor({
        subtotalMinor,
        shippingMinor,
        discountMinor,
        totalMinor,
      });

      const sourceStatus = field(first, "status");
      const mapped = mapWooStatus(sourceStatus);

      const rawDate = field(first, "placedAt");
      const placedAt = parseUtcDate(rawDate);
      if (rawDate !== "" && placedAt === null) {
        throw new RowError(`The order date "${rawDate}" is not a date this shop can read.`);
      }

      const gateway = field(first, "paymentMethod");
      const address2 = field(first, "address2");

      const items =
        layout === "row-per-item"
          ? group.rows.flatMap<WooOrderItemDraft>((row) => {
              const sku = field(row, "itemSku");
              const productName = field(row, "itemName");
              if (sku === "" && productName === "") return [];

              const qty = Math.max(1, Number.parseInt(field(row, "itemQty") || "1", 10) || 1);
              const lineTotal = money(field(row, "itemTotal"), "item total", 0);

              return [{
                sku: sku === "" ? null : sku,
                productName: productName === "" ? (sku || "Imported item") : productName,
                qty,
                unitPriceMinor: Math.round(lineTotal / qty),
              }];
            })
          : [];

      return {
        rowNumber: group.rowNumber,
        sourceRef: group.sourceNumber,
        error: null,
        data: {
          sourceNumber: group.sourceNumber,
          email,
          customerName: field(first, "customerName"),
          phone: field(first, "phone"),
          address1: field(first, "address1"),
          address2: address2 === "" ? null : address2,
          city: field(first, "city"),
          state: field(first, "state"),
          postalCode: field(first, "postalCode"),
          country: field(first, "country"),
          subtotalMinor,
          shippingMinor,
          discountMinor,
          totalMinor,
          status: mapped.status,
          paymentStatus: mapped.paymentStatus,
          sourceStatus,
          // Named so nobody later mistakes an imported Stripe order for a COD
          // one this shop is waiting to collect cash on.
          paymentMethod: gateway === "" ? "Imported" : `Imported (${gateway})`,
          // An unmapped date column is the admin's choice, so the order still
          // imports; a mapped column with an unreadable value is a data problem
          // and failed above.
          placedAt: placedAt ?? new Date(),
          items,
          reconcileNote,
        },
      };
    } catch (error) {
      return {
        rowNumber: group.rowNumber,
        sourceRef: group.sourceNumber,
        data: null,
        error: error instanceof RowError ? error.message : String(error),
      };
    }
  });

  return { units, layout };
}
