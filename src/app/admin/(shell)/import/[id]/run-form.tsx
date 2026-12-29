"use client";

import { useActionState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { FormMessage, buttonClass } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE } from "@/lib/action-state";
import { runChunkAction, type ImportActionState } from "../actions";

/**
 * Drives the import one chunk at a time.
 *
 * With JavaScript it submits itself again as each chunk comes back; without,
 * one press runs one chunk and the page returns with the new numbers and the
 * button again. Either way no single request has to survive the whole job,
 * and because every row's outcome is in the database, closing the tab loses
 * nothing: reopening this page offers Resume.
 */
export function RunForm({
  batchId,
  label,
  done,
  total,
}: {
  batchId: string;
  label: string;
  done: number;
  total: number;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState<ImportActionState, FormData>(
    runChunkAction,
    EMPTY_ACTION_STATE,
  );
  const formRef = useRef<HTMLFormElement>(null);

  const progress = state.progress;

  // Derived, not stored: a loop flag in state would mean setting state from
  // inside the effect that reads it, which is how render loops start.
  const looping = Boolean(progress) && !progress?.finished && state.ok !== false;

  const shownDone = progress?.done ?? done;
  const shownTotal = progress?.total ?? total;
  const percent = shownTotal > 0 ? Math.round((shownDone / shownTotal) * 100) : 0;

  useEffect(() => {
    if (pending) return;

    // Stop on a failure as well as on completion: a loop that kept asking
    // after an error would hammer the server with the same error.
    if (progress && (progress.finished || state.ok === false)) {
      router.refresh();
      return;
    }
    if (looping) formRef.current?.requestSubmit();
  }, [pending, looping, progress, state.ok, router]);

  const busy = pending || looping;

  return (
    <form ref={formRef} action={action} className="flex flex-col gap-3">
      <input type="hidden" name="batchId" value={batchId} />

      {shownTotal > 0 ? (
        <div className="flex flex-col gap-1">
          <div
            className="h-2 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"
            role="progressbar"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="h-full bg-zinc-900 transition-[width] dark:bg-zinc-100"
              style={{ width: `${percent}%` }}
            />
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {shownDone} of {shownTotal} ({percent}%)
            {progress
              ? ` — ${progress.created} created, ${progress.updated} updated, ${progress.skipped} skipped, ${progress.failed} failed`
              : ""}
          </p>
        </div>
      ) : null}

      <FormMessage ok={state.ok} message={state.message} />

      <div className="flex items-center gap-3">
        {busy ? (
          <button type="button" disabled className={buttonClass}>
            Working...
          </button>
        ) : (
          <SubmitButton pendingLabel="Working...">{label}</SubmitButton>
        )}
        <noscript>
          <span className="text-xs text-zinc-500">
            Press again to run the next batch of rows.
          </span>
        </noscript>
      </div>
    </form>
  );
}
