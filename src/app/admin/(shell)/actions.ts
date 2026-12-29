"use server";

import { updateTag } from "next/cache";
import { requireOwner } from "@/lib/auth";
import { sweepCarts } from "@/lib/carts-admin";
import { sweepImportFiles } from "@/lib/import/batches";
import { TAGS } from "@/lib/cache-tags";
import { CartSweepSchema, fieldErrors } from "@/lib/validation";
import { failed, succeeded, type ActionState } from "@/lib/action-state";

/** How long an uploaded import CSV is kept before the sweep may delete it. */
const IMPORT_FILE_RETENTION_DAYS = 30;

/**
 * Dashboard housekeeping.
 *
 * requireOwner(), not requireAdmin(): deleting rows cannot be undone from
 * inside the admin, which is the same test that makes deleting a product an
 * owner's call. It throws rather than redirects, because a Server Action is
 * reachable by direct POST whatever the screen renders.
 */
export async function sweepCartsAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireOwner();

  const parsed = CartSweepSchema.safeParse({
    days: String(formData.get("days") ?? ""),
    includeFilled: formData.get("includeFilled") === "on",
  });
  if (!parsed.success) {
    return failed("Check the threshold.", fieldErrors(parsed.error));
  }

  const { days, includeFilled } = parsed.data;
  const { deleted, artworkRemoved } = await sweepCarts(days, includeFilled);
  const artwork =
    artworkRemoved > 0
      ? ` Removed ${artworkRemoved} unused artwork file${artworkRemoved === 1 ? "" : "s"}.`
      : "";

  if (deleted === 0) {
    return succeeded(
      `Nothing to clear: no ${includeFilled ? "" : "empty "}cart has been quiet for ${days} day${days === 1 ? "" : "s"}.${artwork}`,
    );
  }

  return succeeded(
    `Cleared ${deleted} ${includeFilled ? "abandoned" : "empty"} cart${deleted === 1 ? "" : "s"} quiet for ${days} day${days === 1 ? "" : "s"} or more.${artwork}`,
  );
}

/**
 * Reclaims the disk the uploaded import CSVs are sitting on.
 *
 * Deletes the FILES only. The ImportBatch and ImportRow rows stay: they are
 * the record that a product or an order came from an import, and re-running a
 * file is only a no-op for as long as they exist. See lib/import/batches.ts.
 */
export async function sweepImportFilesAction(
  // Both are required by useActionState's call shape and neither is read:
  // the threshold is fixed, so this form has no fields to validate.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _previous: ActionState,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _formData: FormData,
): Promise<ActionState> {
  await requireOwner();

  const cleared = await sweepImportFiles(IMPORT_FILE_RETENTION_DAYS);
  updateTag(TAGS.imports);

  if (cleared === 0) {
    return succeeded(
      `Nothing to clear: no import file is older than ${IMPORT_FILE_RETENTION_DAYS} days.`,
    );
  }

  return succeeded(
    `Cleared ${cleared} import file${cleared === 1 ? "" : "s"} older than ${IMPORT_FILE_RETENTION_DAYS} days. Their records were kept, so re-importing the same file still changes nothing.`,
  );
}
