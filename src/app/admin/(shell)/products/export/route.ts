import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/auth";
import { LOGIN_EXPIRED_PATH } from "@/lib/session";
import { getSettings } from "@/lib/settings";
import { toCsv, withBom } from "@/lib/csv";
import { toMajor } from "@/lib/money";
import {
  PRODUCT_EXPORT_LIMIT,
  listProductsForExport,
} from "@/lib/products-admin";
import { PRODUCT_STATUSES } from "@/lib/validation";

/**
 * The catalogue as a CSV, one row per variant.
 *
 * A route handler rather than a Server Action, for the same reasons as the
 * order export: the answer is a file, the link is an ordinary GET that works
 * with JavaScript off, and the URL carries the filters, so
 * /admin/products/export?stock=low is "what I need to reorder".
 */

/** Minor units to the plain decimal a spreadsheet can add up. */
function major(minor: number | null): string {
  return minor === null ? "" : toMajor(minor).toFixed(2);
}

const HEADERS = [
  "Product",
  "Slug",
  "Status",
  "Featured",
  "Brand",
  "Categories",
  "Tracks stock",
  "Max per order",
  "SKU",
  "Variant",
  "Currency",
  "Price",
  "Compare at",
  "Cost",
  "Stock",
  "Low stock at",
  "Variant active",
  "Updated",
];

export async function GET(request: Request) {
  // Not requireAdmin(): this is a download, and a signed-out click should land
  // on the login page rather than hand back a file-shaped error.
  const admin = await getCurrentAdmin();
  if (!admin) redirect(LOGIN_EXPIRED_PATH);

  const params = new URL(request.url).searchParams;
  const status = PRODUCT_STATUSES.find(
    (value) => value === params.get("status"),
  );
  const stock = params.get("stock") ?? undefined;
  const categorySlug = (params.get("category") ?? "").trim();

  const [settings, rows] = await Promise.all([
    getSettings(),
    listProductsForExport({
      q: (params.get("q") ?? "").trim(),
      status,
      categorySlug,
      stock,
    }),
  ]);

  const csv = toCsv(
    HEADERS,
    rows.map((row) => [
      row.productName,
      row.slug,
      row.status,
      row.isFeatured ? "yes" : "no",
      row.brand,
      row.categories,
      row.trackInventory ? "yes" : "no",
      row.maxPerOrder === 0 ? "" : row.maxPerOrder,
      row.sku,
      row.variantLabel,
      settings.currency,
      major(row.priceMinor),
      major(row.compareAtMinor),
      major(row.costMinor),
      row.stock,
      row.lowStockAt,
      row.isActive ? "yes" : "no",
      row.updatedAt.toISOString(),
    ]),
  );

  // Dated and filtered in the name, because these files end up in a folder
  // together and "products.csv (3)" tells nobody anything.
  const stamp = new Date().toISOString().slice(0, 10);
  const parts = ["products", status?.toLowerCase(), stock, stamp];
  const filename = `${parts.filter(Boolean).join("-")}.csv`;

  return new Response(withBom(csv), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      // The filename is built from an enum and a date, never from `q`, so
      // there is nothing in it that could break out of the header.
      "content-disposition": `attachment; filename="${filename}"`,
      // Cost prices and margins: not a file to leave in a shared cache.
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      // Counted in products, not rows: the limit is applied to the query.
      ...(rows.length >= PRODUCT_EXPORT_LIMIT
        ? { "x-export-truncated": String(PRODUCT_EXPORT_LIMIT) }
        : {}),
    },
  });
}
