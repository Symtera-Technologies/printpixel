import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/auth";
import { LOGIN_EXPIRED_PATH } from "@/lib/session";
import { getSettings } from "@/lib/settings";
import { toCsv, withBom } from "@/lib/csv";
import { toMajor } from "@/lib/money";
import {
  CUSTOMER_EXPORT_LIMIT,
  listCustomersForExport,
} from "@/lib/customers-admin";

/**
 * The member accounts as a CSV, with what each has spent.
 *
 * The same shape as the order and product exports: a plain GET link that
 * carries the screen's filter, so it works with scripting off and the URL
 * says what is in the file.
 */

const HEADERS = [
  "Name",
  "Email",
  "Phone",
  "City",
  "Country",
  "Account",
  "Orders",
  "Currency",
  "Spent",
  "Joined",
  "Last signed in",
];

export async function GET(request: Request) {
  // Not requireAdmin(): this is a download, and a signed-out click should land
  // on the login page rather than hand back a file-shaped error.
  const admin = await getCurrentAdmin();
  if (!admin) redirect(LOGIN_EXPIRED_PATH);

  const q = (new URL(request.url).searchParams.get("q") ?? "").trim();

  const [settings, rows] = await Promise.all([
    getSettings(),
    listCustomersForExport({ q: q || undefined }),
  ]);

  const csv = toCsv(
    HEADERS,
    rows.map((row) => [
      row.name,
      row.email,
      row.phone ?? "",
      row.city ?? "",
      row.country ?? "",
      row.isActive ? "open" : "closed",
      row.orderCount,
      settings.currency,
      toMajor(row.spentMinor).toFixed(2),
      row.createdAt.toISOString(),
      row.lastLoginAt ? row.lastLoginAt.toISOString() : "",
    ]),
  );

  const stamp = new Date().toISOString().slice(0, 10);

  return new Response(withBom(csv), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      // Built from a date alone, never from `q`, so there is nothing in it
      // that could break out of the header.
      "content-disposition": `attachment; filename="customers-${stamp}.csv"`,
      // Names, emails and phone numbers: never cached anywhere.
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...(rows.length >= CUSTOMER_EXPORT_LIMIT
        ? { "x-export-truncated": String(CUSTOMER_EXPORT_LIMIT) }
        : {}),
    },
  });
}
