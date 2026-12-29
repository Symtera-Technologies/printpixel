import { redirect } from "next/navigation";
import { artworkDownload } from "@/lib/artwork";
import { getCurrentAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { artworkFileName } from "@/lib/print-jobs";
import { LOGIN_EXPIRED_PATH } from "@/lib/session";

/**
 * The file sent with a quote request, byte for byte.
 *
 * The same door as an order's artwork (admin/orders/[number]/artwork): the URL
 * names a request, never a file, and the path comes from the Artwork row that
 * request points at.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  // Not requireAdmin(): a signed-out click should land on the login page
  // rather than hand back a file-shaped error.
  const admin = await getCurrentAdmin();
  if (!admin) redirect(LOGIN_EXPIRED_PATH);

  const { id } = await params;
  const quote = await prisma.quoteRequest.findUnique({
    where: { id },
    select: {
      name: true,
      product: true,
      artwork: {
        select: { originalPath: true, originalName: true, mime: true },
      },
    },
  });

  const download = quote?.artwork
    ? await artworkDownload(
        quote.artwork,
        // "quote_Ayesha-Khan_A5-flyers_logo.png": the same naming as a job's
        // file, with the request's own words where the order number goes.
        artworkFileName({
          orderNumber: "quote",
          sideLabel: quote.name,
          placement: quote.product,
          ...quote.artwork,
        }),
      )
    : null;

  return (
    download ??
    new Response("That artwork is not available.", {
      status: 404,
      headers: { "cache-control": "no-store" },
    })
  );
}
