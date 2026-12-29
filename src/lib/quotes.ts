import "server-only";
import { after } from "next/server";
import { saveArtwork } from "./artwork";
import { readMailSettings, sendMail } from "./mail";
import { prisma } from "./prisma";
import { clientKey, firstRefusal } from "./rate-limit";
import { absoluteUrl } from "./site-url";
import { UploadError } from "./uploads";
import type { QuoteInput } from "./validation";

/**
 * Quote requests: the one write behind the public form on /p/custom-quote.
 *
 * Anybody can post here, signed in or not, so the form is budgeted three
 * ways. The first two are about one person; the third is what stops a script
 * filling the table when no trusted proxy says who is asking (clientKey() is
 * null then, and a phone number costs nothing to invent).
 */

const HOUR_MS = 60 * 60 * 1000;
// Somebody asking about several jobs in one sitting stays well inside these.
const PER_CALLER = 6;
const PER_PHONE = 4;
const EVERYBODY = 40;

export type QuoteResult =
  { ok: true } | { ok: false; message: string; errors?: Record<string, string> };

export async function createQuoteRequest(
  input: QuoteInput,
  file: File | null,
): Promise<QuoteResult> {
  const refused = firstRefusal([
    { key: await clientKey("quote"), limit: PER_CALLER, windowMs: HOUR_MS },
    {
      key: `quote:${input.phone.replace(/[^0-9]/g, "")}`,
      limit: PER_PHONE,
      windowMs: HOUR_MS,
    },
    { key: "quote:everybody", limit: EVERYBODY, windowMs: HOUR_MS },
  ]);
  if (refused) {
    const minutes = Math.max(1, Math.ceil(refused.retryAfterSeconds / 60));
    return {
      ok: false,
      message: `Too many requests have come in. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and send it again.`,
    };
  }

  let artworkId: string | null = null;
  if (file) {
    try {
      artworkId = (await saveArtwork(file)).id;
    } catch (error) {
      if (!(error instanceof UploadError)) throw error;
      return {
        ok: false,
        message: "The artwork could not be used. The rest of the form is fine.",
        errors: { artwork: error.message },
      };
    }
  }

  // Should this insert fail, the artwork is left pointing at nothing and the
  // housekeeping sweep removes it (sweepOrphanArtwork in lib/artwork.ts).
  await prisma.quoteRequest.create({
    data: {
      product: input.product,
      quantity: input.quantity,
      city: input.city,
      neededBy: input.neededBy ? new Date(input.neededBy) : null,
      details: input.details,
      name: input.name,
      phone: input.phone,
      email: input.email || null,
      artworkId,
    },
  });

  // After the response, for the reason the order email is: the request is
  // saved, and nobody should watch a spinner while an SMTP server thinks.
  after(() => tellTheShop(input, artworkId !== null));
  return { ok: true };
}

/**
 * A note to the shop's own inbox, when it has one (mail.notifyAddress, the
 * address that already gets a copy of every new order). Never throws: the
 * request is in the admin either way.
 */
async function tellTheShop(quote: QuoteInput, hasArtwork: boolean): Promise<void> {
  try {
    const mail = await readMailSettings();
    if (mail.mode === "off" || !mail.notifyAddress) return;

    const result = await sendMail({
      to: mail.notifyAddress,
      // One line by construction: QuoteSchema refuses a line break in either.
      subject: `Quote request from ${quote.name} -- ${quote.product.slice(0, 80)}`,
      text: [
        `${quote.name} asked for a quote.`,
        "",
        `What: ${quote.product}`,
        `Quantity: ${quote.quantity}`,
        `Deliver to: ${quote.city}`,
        `Needed by: ${quote.neededBy || "no date given"}`,
        `Artwork: ${hasArtwork ? "attached, in the admin" : "none sent"}`,
        "",
        quote.details || "No further details.",
        "",
        `Phone: ${quote.phone}`,
        `Email: ${quote.email || "none given"}`,
        "",
        `Answer it here: ${absoluteUrl("/admin/quotes")}`,
      ].join("\n"),
    });
    if (!result.ok) {
      console.error(`[quotes] could not email the shop: ${result.detail}`);
    }
  } catch (error) {
    console.error("[quotes] could not email the shop", error);
  }
}
