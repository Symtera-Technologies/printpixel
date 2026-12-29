"use client";

import { useActionState } from "react";
import { FormMessage } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE } from "@/lib/action-state";
import { cancelBatchAction, type ImportActionState } from "../actions";

/**
 * Stops a batch between chunks. Whatever is already imported stays, and its
 * ledger rows stay with it -- so re-running the same file later picks up the
 * remainder rather than making second copies of the first half.
 */
export function StopForm({ batchId }: { batchId: string }) {
  const [state, action] = useActionState<ImportActionState, FormData>(
    cancelBatchAction,
    EMPTY_ACTION_STATE,
  );

  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="batchId" value={batchId} />
      <FormMessage ok={state.ok} message={state.message} />
      <div>
        <SubmitButton
          variant="secondary"
          confirm="Stop this import? Anything already imported stays."
        >
          Stop
        </SubmitButton>
      </div>
    </form>
  );
}
