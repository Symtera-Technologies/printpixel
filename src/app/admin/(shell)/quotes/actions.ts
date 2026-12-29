"use server";

import { refresh } from "next/cache";
import { recordActivity } from "@/lib/activity";
import { deleteArtwork } from "@/lib/artwork";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/**
 * Working through the quote requests.
 *
 * Staff and owners both: answering a customer is running the shop, not
 * changing it. The answer itself is given by phone or email -- the shop's own
 * -- so what is recorded here is only that it was given, and when.
 *
 * Each action ends in refresh(): the screen reads straight from the database,
 * so no cache tag would bring the new state back.
 */

/** The request, and enough of it to say in the log which one this was. */
function findQuote(id: string) {
  return prisma.quoteRequest.findUnique({
    where: { id },
    select: { name: true, product: true, artworkId: true },
  });
}

export async function setQuoteAnsweredAction(
  id: string,
  answered: boolean,
): Promise<void> {
  const admin = await requireAdmin();

  const quote = await findQuote(id);
  if (!quote) return;

  await prisma.quoteRequest.update({
    where: { id },
    data: { answeredAt: answered ? new Date() : null },
  });
  await recordActivity({
    actor: admin,
    entity: "quote",
    entityId: id,
    message: `${answered ? "Answered" : "Reopened"} ${quote.name}'s quote request for ${quote.product}.`,
  });
  refresh();
}

export async function deleteQuoteAction(id: string): Promise<void> {
  const admin = await requireAdmin();

  const quote = await findQuote(id);
  if (!quote) return;

  await prisma.quoteRequest.delete({ where: { id } });
  // The file was sent for this request and nothing else points at it.
  if (quote.artworkId) await deleteArtwork([quote.artworkId]);

  await recordActivity({
    actor: admin,
    entity: "quote",
    entityId: id,
    message: `Deleted ${quote.name}'s quote request for ${quote.product}.`,
  });
  refresh();
}
