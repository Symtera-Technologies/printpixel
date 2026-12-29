import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/auth";
import { LOGIN_EXPIRED_PATH } from "@/lib/session";
import { artworkDownload } from "@/lib/artwork";
import { getOrderPrintOriginal } from "@/lib/orders-admin";
import { artworkFileName } from "@/lib/print-jobs";

/**
 * The file a customer uploaded, byte for byte, for the press.
 *
 * The shop window only ever sees a WebP preview; the original is kept where no
 * URL reaches it, and this is the one door. Staff and owners both: preparing a
 * job is running the shop, not changing it.
 *
 * The URL names an order and one of its prints, never a file. The path comes
 * from the Artwork row that print points at, so there is nothing in the
 * request that could be bent into reading some other file.
 */

function notFound(): Response {
  return new Response("That artwork is not available.", {
    status: 404,
    headers: { "cache-control": "no-store" },
  });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ number: string; printId: string }> },
) {
  // Not requireAdmin(): this is a download, and a signed-out click should land
  // on the login page rather than hand back a file-shaped error.
  const admin = await getCurrentAdmin();
  if (!admin) redirect(LOGIN_EXPIRED_PATH);

  const { number, printId } = await params;
  const print = await getOrderPrintOriginal(number, printId);
  if (!print) return notFound();

  return (
    (await artworkDownload(
      print,
      artworkFileName({ orderNumber: number, ...print }),
    )) ?? notFound()
  );
}
