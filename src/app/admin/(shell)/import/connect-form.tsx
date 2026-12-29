"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Field,
  FormMessage,
  buttonClass,
  inputClass,
  labelClass,
} from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { EMPTY_ACTION_STATE } from "@/lib/action-state";
import { fetchChunkAction, type ImportActionState } from "./actions";

/**
 * Reads a live WooCommerce shop, one page per submit.
 *
 * The same loop the commit uses -- submit itself again until the server says
 * finished -- for the same reason: a shop of thousands of products is hundreds
 * of requests to somebody else's WordPress, and no single request of ours
 * should have to survive all of them.
 *
 * The key pair stays in this form. It is posted with each page and stored
 * nowhere, which is why this is a client component holding its own state
 * rather than a plain form that would come back blank: the loop needs the
 * credentials for page two.
 *
 * Which is also why these fields are readOnly while it works and not
 * disabled. A disabled field is not in the submitted body at all, so the
 * second press arrived with no shop and no key -- the loop stopped after one
 * page and said the address was missing, on a form that was visibly holding
 * it. The one field that can be disabled is the kind, because once the batch
 * exists its id is what says what the batch holds.
 */
export function ConnectForm({
  resume,
}: {
  /** A batch left part-read, to carry on instead of starting another. */
  resume?: { batchId: string; host: string; kind: string };
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState<ImportActionState, FormData>(
    fetchChunkAction,
    EMPTY_ACTION_STATE,
  );
  const formRef = useRef<HTMLFormElement>(null);

  const [kind, setKind] = useState<"products" | "orders">("products");
  const [storeUrl, setStoreUrl] = useState(resume?.host ?? "");
  const [consumerKey, setConsumerKey] = useState("");
  const [consumerSecret, setConsumerSecret] = useState("");

  // A resumed batch already exists, so the very first press must add to it.
  const batchId = state.batchId ?? resume?.batchId;
  const progress = state.progress;

  // Derived, not stored, exactly as in RunForm: a loop flag in state means
  // setting state from inside the effect that reads it.
  const looping = Boolean(progress) && !progress?.finished && state.ok !== false;

  const done = progress?.done ?? 0;
  const total = progress?.total ?? 0;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;

  useEffect(() => {
    if (pending) return;

    if (progress?.finished && batchId) {
      // The shop is read. From here on it is an ordinary import, so hand over
      // to the screen that previews and commits one.
      router.push(`/admin/import/${batchId}`);
      return;
    }
    if (looping) formRef.current?.requestSubmit();
  }, [pending, looping, progress, batchId, router]);

  const busy = pending || looping;

  return (
    <form ref={formRef} action={action} className="flex flex-col gap-4">
      {batchId ? <input type="hidden" name="batchId" value={batchId} /> : null}

      {/* A resumed batch already knows what it holds, and its id is what the
          action reads -- so the field is not only locked, it is gone. */}
      {resume ? null : (
        <Field label="What should come across?" htmlFor="connect-kind">
          <select
            id="connect-kind"
            name="kind"
            value={kind}
            onChange={(event) => setKind(event.target.value as "products" | "orders")}
            disabled={busy}
            className={inputClass}
          >
            <option value="products">Products</option>
            <option value="orders">Orders</option>
          </select>
        </Field>
      )}

      <Field
        label="Your WordPress address"
        htmlFor="storeUrl"
        hint="For example oldshop.com. It needs to still be online."
        error={state.errors?.storeUrl}
      >
        <input
          id="storeUrl"
          name="storeUrl"
          value={storeUrl}
          onChange={(event) => setStoreUrl(event.target.value)}
          placeholder="oldshop.com"
          autoComplete="off"
          readOnly={busy}
          required
          className={inputClass}
        />
      </Field>

      <Field
        label="Consumer key"
        htmlFor="consumerKey"
        error={state.errors?.consumerKey}
      >
        <input
          id="consumerKey"
          name="consumerKey"
          value={consumerKey}
          onChange={(event) => setConsumerKey(event.target.value)}
          placeholder="ck_..."
          autoComplete="off"
          spellCheck={false}
          readOnly={busy}
          required
          className={inputClass}
        />
      </Field>

      <Field
        label="Consumer secret"
        htmlFor="consumerSecret"
        error={state.errors?.consumerSecret}
      >
        <input
          id="consumerSecret"
          name="consumerSecret"
          type="password"
          value={consumerSecret}
          onChange={(event) => setConsumerSecret(event.target.value)}
          placeholder="cs_..."
          autoComplete="off"
          readOnly={busy}
          required
          className={inputClass}
        />
      </Field>

      <div className="rounded-md bg-zinc-50 p-3 text-xs text-zinc-600 dark:bg-zinc-800/50 dark:text-zinc-400">
        <p>
          In WordPress, go to <strong>WooCommerce &rarr; Settings &rarr; Advanced
          &rarr; REST API</strong> and add a key with <strong>Read</strong>
          {" "}permission. Copy both halves it shows you &mdash; it only shows
          them once.
        </p>
        <p className="mt-2">
          The key is used to read the shop and is not saved here. If you close
          this page while it is reading, paste it again to carry on.
        </p>
      </div>

      {total > 0 ? (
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
            Read {done} of {total} ({percent}%)
          </p>
        </div>
      ) : null}

      <FormMessage ok={state.ok} message={state.message} />

      <div className="flex items-center gap-3">
        {busy ? (
          <button type="button" disabled className={buttonClass}>
            Reading the shop...
          </button>
        ) : (
          <SubmitButton pendingLabel="Reading the shop...">
            {batchId ? "Carry on reading" : "Read the shop"}
          </SubmitButton>
        )}
        <noscript>
          <span className="text-xs text-zinc-500">
            Press again for the next page of the shop.
          </span>
        </noscript>
      </div>

      <p className={labelClass}>
        {resume
          ? `This carries on reading ${resume.kind === "products" ? "products" : "orders"} from where it stopped. Nothing already read is fetched again.`
          : "Nothing is written here until you have seen a preview. Bring products across before orders, so order lines can find their products."}
      </p>
    </form>
  );
}
