import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/auth";
import { LOGIN_EXPIRED_PATH } from "@/lib/session";
import { getSettings } from "@/lib/settings";
import { toCsv, withBom } from "@/lib/csv";
import { toMajor } from "@/lib/money";
import {
  isOrderStatus,
  listOrdersForExport,
  ORDER_EXPORT_LIMIT,
} from "@/lib/orders-admin";
import { PAYMENT_STATUSES } from "@/lib/validation";

/**
 * The order queue as a CSV.
 *
 * A route handler rather than a Server Action because the answer is a file:
 * the link is an ordinary GET that the browser downloads, so it works with
 * JavaScript off like everything else in this admin, and the URL carries the
 * filters -- /admin/orders/export?status=CONFIRMED is "the orders I have to
 * pack", bookmarkable and sendable.
 *
 * Reading the URL and the cookie both stop prerendering, so this runs at
 * request time without any route config.
 */

/** Minor units to the plain decimal a spreadsheet can add up. */
function major(minor: number): string {
  return toMajor(minor).toFixed(2);
}

/** Dates as ISO, which is the only format every spreadsheet parses the same. */
function iso(value: Date | null): string {
  return value ? value.toISOString() : "";
}

const HEADERS = [
  "Order",
  "Placed",
  "Status",
  "Payment",
  "Method",
  "Customer",
  "Phone",
  "Email",
  "Address 1",
  "Address 2",
  "City",
  "State",
  "Postcode",
  "Country",
  "Delivery note",
  "Items",
  "Customisation",
  "Units",
  "Currency",
  "Subtotal",
  "Shipping",
  "Discount",
  "Total",
  "Shipped",
  "Delivered",
  "Paid",
  "Cancelled",
];

export async function GET(request: Request) {
  // Not requireAdmin(): this is a download, and a signed-out click should land
  // on the login page rather than hand back a file-shaped error.
  const admin = await getCurrentAdmin();
  if (!admin) redirect(LOGIN_EXPIRED_PATH);

  const params = new URL(request.url).searchParams;
  const q = (params.get("q") ?? "").trim();
  const statusParam = params.get("status") ?? "";
  const status = isOrderStatus(statusParam) ? statusParam : undefined;
  const payment = PAYMENT_STATUSES.find(
    (value) => value === params.get("payment"),
  );

  const [settings, rows] = await Promise.all([
    getSettings(),
    listOrdersForExport({ q, status, payment }),
  ]);

  const csv = toCsv(
    HEADERS,
    rows.map((order) => [
      order.number,
      iso(order.placedAt),
      order.status,
      order.paymentStatus,
      order.paymentMethod,
      order.customerName,
      order.phone,
      order.email,
      order.address1,
      order.address2 ?? "",
      order.city,
      order.state,
      order.postalCode,
      order.country,
      order.notes ?? "",
      order.items,
      order.customisation,
      order.itemCount,
      settings.currency,
      major(order.subtotalMinor),
      major(order.shippingMinor),
      major(order.discountMinor),
      major(order.totalMinor),
      iso(order.shippedAt),
      iso(order.deliveredAt),
      iso(order.paidAt),
      iso(order.cancelledAt),
    ]),
  );

  // Dated and filtered in the name, because these files end up in a folder
  // together and "orders.csv (3)" tells nobody anything.
  const stamp = new Date().toISOString().slice(0, 10);
  const parts = ["orders", status?.toLowerCase(), payment?.toLowerCase(), stamp];
  const filename = `${parts.filter(Boolean).join("-")}.csv`;

  return new Response(withBom(csv), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      // The filename is built from an enum and a date, never from `q`, so
      // there is nothing in it that could break out of the header.
      "content-disposition": `attachment; filename="${filename}"`,
      // Customer names, addresses and phone numbers: never cached anywhere.
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      // Not a header anybody needs, but it is the one honest way to say the
      // file was cut short.
      ...(rows.length === ORDER_EXPORT_LIMIT
        ? { "x-export-truncated": String(ORDER_EXPORT_LIMIT) }
        : {}),
    },
  });
}
