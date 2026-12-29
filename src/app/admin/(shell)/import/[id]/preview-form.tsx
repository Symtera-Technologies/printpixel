"use client";

import { useActionState } from "react";
import { FormMessage, inputClass, labelClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE } from "@/lib/action-state";
import { previewBatchAction, type ImportActionState } from "../actions";

/**
 * The settings that decide what the run is allowed to do, and the button that
 * reads the file. Reading writes no product and no order -- only the import's
 * own ledger of what it found.
 */
export function PreviewForm({
  batchId,
  kind,
  updateExisting,
  importImages,
  defaultStatus,
}: {
  batchId: string;
  kind: string;
  updateExisting: boolean;
  importImages: boolean;
  defaultStatus: string;
}) {
  const [state, action] = useActionState<ImportActionState, FormData>(
    previewBatchAction,
    EMPTY_ACTION_STATE,
  );

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="batchId" value={batchId} />

      {kind === "products" ? (
        <>
          <label className="flex items-start gap-2 text-sm text-zinc-700 dark:text-zinc-300">
            <input
              type="checkbox"
              name="updateExisting"
              defaultChecked={updateExisting}
              className="mt-0.5"
            />
            <span>
              Update products that already have this SKU
              <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                Off by default, so an import never touches anything you typed in
                by hand. Even with it on, web addresses and images are left
                alone.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2 text-sm text-zinc-700 dark:text-zinc-300">
            <input
              type="checkbox"
              name="importImages"
              defaultChecked={importImages}
              className="mt-0.5"
            />
            <span>
              Download the product photographs from the old site
              <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                The WordPress site has to still be online: the pictures are
                fetched from it one by one, after the products are in.
              </span>
            </span>
          </label>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="defaultStatus" className={labelClass}>
              Import products as
            </label>
            <select
              id="defaultStatus"
              name="defaultStatus"
              defaultValue={defaultStatus}
              className={inputClass}
            >
              <option value="DRAFT">Drafts &mdash; invisible until you publish them</option>
              <option value="PUBLISHED">Published &mdash; live on the shop at once</option>
            </select>
          </div>
        </>
      ) : (
        <input type="hidden" name="defaultStatus" value="DRAFT" />
      )}

      <FormMessage ok={state.ok} message={state.message} />

      <div>
        <SubmitButton pendingLabel="Reading...">Read and preview</SubmitButton>
      </div>
    </form>
  );
}
