import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireOwner } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { parseCsv } from "@/lib/csv";
import { REST_SOURCE } from "@/lib/import/snapshot";
import { readImportFile } from "@/lib/import-storage";
import { mappingOf, optionsOf } from "@/lib/import/batches";
import { ORDER_FIELDS, suggestMapping } from "@/lib/import/mapping";
import { Badge, Card, secondaryButtonClass } from "@/components/ui/form";
import { MappingForm } from "./mapping-form";
import { PreviewForm } from "./preview-form";
import { RunForm } from "./run-form";
import { StopForm } from "./stop-form";
import { ConnectForm } from "../connect-form";

export const metadata: Metadata = { title: "Import" };

function Counters({
  batch,
}: {
  batch: {
    totalRows: number;
    doneRows: number;
    created: number;
    updated: number;
    skipped: number;
    failed: number;
    imageTotal: number;
    imageDone: number;
    imageFailed: number;
  };
}) {
  const items: [string, number][] = [
    ["Rows", batch.totalRows],
    ["Done", batch.doneRows],
    ["Created", batch.created],
    ["Updated", batch.updated],
    ["Skipped", batch.skipped],
    ["Failed", batch.failed],
  ];
  if (batch.imageTotal > 0) {
    items.push(
      ["Images", batch.imageTotal],
      ["Fetched", batch.imageDone],
      ["Missed", batch.imageFailed],
    );
  }

  return (
    <dl className="grid grid-cols-3 gap-3 sm:grid-cols-6">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-zinc-500 dark:text-zinc-400">{label}</dt>
          <dd className="font-display text-2xl text-zinc-900 dark:text-zinc-50">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

async function BatchDetail({ params }: { params: Promise<{ id: string }> }) {
  await requireOwner();
  const { id } = await params;

  const batch = await prisma.importBatch.findUnique({ where: { id } });
  if (!batch) notFound();

  const options = optionsOf(batch);
  const mapping = mappingOf(batch);
  const isOrders = batch.kind === "orders";
  // A connected import has no columns to map: the API answers in fields, so
  // the mapping step does not apply and there is no CSV to read a header from.
  const isCsv = batch.source !== REST_SOURCE;

  // The header row, for the mapping screen. Read here rather than in the form
  // so the uploaded file never leaves the server.
  let headers: string[] = [];
  if (isOrders && isCsv && batch.storagePath) {
    try {
      headers = parseCsv(await readImportFile(batch.storagePath))[0] ?? [];
    } catch {
      headers = [];
    }
  }

  const needsMapping = isOrders && isCsv && Object.keys(mapping).length === 0;
  const suggested = needsMapping ? suggestMapping(headers) : mapping;

  const [problems, pending] = await Promise.all([
    prisma.importRow.findMany({
      where: { batchId: id, outcome: "FAILED" },
      orderBy: { rowNumber: "asc" },
      take: 50,
    }),
    prisma.importRow.count({
      where: { batchId: id, outcome: { in: ["PENDING", "CLAIMED"] } },
    }),
  ]);

  // Still being read from the shop: the owner closed the tab, or came here
  // from the history. Only the screen that holds the key can carry on.
  const fetching = batch.status === "FETCHING";
  const previewed = !fetching && batch.status !== "PENDING";
  const running = batch.status === "RUNNING" || batch.status === "IMAGES";
  const finished = batch.status === "DONE" || batch.status === "CANCELLED";
  const onImages = batch.status === "IMAGES";

  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
            {batch.filename}
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            {batch.kind === "products" ? "Products" : "Orders"} &middot;{" "}
            {batch.source === REST_SOURCE ? "connected" : "uploaded"}{" "}
            {batch.createdAt.toISOString().slice(0, 16).replace("T", " ")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={batch.status === "DONE" ? "green" : "neutral"}>
            {batch.status}
          </Badge>
          <Link href="/admin/import" className={secondaryButtonClass}>
            All imports
          </Link>
        </div>
      </header>

      {fetching ? (
        <Card title="Still reading that shop">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {batch.doneRows} of {batch.totalRows || "?"}{" "}
            {batch.kind === "products" ? "products" : "orders"} have been read
            from {batch.filename}. The key is not kept, so carrying on means
            pasting it again &mdash; nothing already read is fetched twice.
          </p>
          <div className="mt-4 max-w-md">
            <ConnectForm
              resume={{ batchId: id, host: batch.filename, kind: batch.kind }}
            />
          </div>
        </Card>
      ) : null}

      {needsMapping ? (
        <Card
          title="Which column means what?"
          description="WooCommerce has no order exporter of its own, so no two plugins agree on a column name. Tell us once and it is remembered."
        >
          <MappingForm
            batchId={id}
            headers={headers}
            fields={ORDER_FIELDS.map((field) => ({
              key: field.key,
              label: field.label,
              required: field.required,
              chosen: suggested[field.key] ?? "",
            }))}
          />
        </Card>
      ) : null}

      {/* Not while fetching: previewing a half-read shop would import the
          part that arrived and call the batch finished, which is the silent
          partial import the whole ledger exists to prevent. */}
      {!needsMapping && !previewed && !fetching ? (
        <Card
          title="Read the file"
          description="Nothing is written yet. You will see exactly what would happen, and can change these settings first."
        >
          <PreviewForm
            batchId={id}
            kind={batch.kind}
            updateExisting={options.updateExisting}
            importImages={options.importImages}
            defaultStatus={options.defaultStatus}
          />
        </Card>
      ) : null}

      {previewed ? (
        <Card title="What is in this file">
          <Counters batch={batch} />

          {batch.status === "PREVIEWED" ? (
            <p className="mt-4 text-sm text-zinc-600 dark:text-zinc-400">
              Nothing has been written yet. Starting will create{" "}
              {batch.totalRows - batch.failed}{" "}
              {batch.kind === "products" ? "product" : "order"}
              {batch.totalRows - batch.failed === 1 ? "" : "s"}.
            </p>
          ) : null}

          {!finished ? (
            <div className="mt-4">
              <RunForm
                batchId={id}
                label={
                  batch.status === "PREVIEWED"
                    ? "Start the import"
                    : onImages
                      ? "Fetch the photographs"
                      : "Resume"
                }
                done={onImages ? batch.imageDone + batch.imageFailed : batch.doneRows}
                total={onImages ? batch.imageTotal : batch.totalRows}
              />
            </div>
          ) : null}

          {!finished && (running || pending > 0) ? (
            <div className="mt-4">
              <StopForm batchId={id} />
            </div>
          ) : null}
        </Card>
      ) : null}

      {problems.length > 0 ? (
        <Card
          title={`${problems.length} row${problems.length === 1 ? "" : "s"} that cannot be imported`}
          description="Everything else still goes in. The full list is in the report."
        >
          <ul className="flex flex-col gap-2 text-sm">
            {problems.map((row) => (
              <li key={row.id} className="flex gap-3">
                <span className="shrink-0 font-mono text-xs text-zinc-500">
                  line {row.rowNumber}
                </span>
                <span className="text-zinc-700 dark:text-zinc-300">
                  {row.message}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {batch.totalRows > 0 ? (
        <p className="text-sm">
          <a
            href={`/admin/import/${id}/report`}
            className="text-zinc-700 underline underline-offset-2 dark:text-zinc-300"
          >
            Download the full report
          </a>
          <span className="text-zinc-500 dark:text-zinc-400">
            {" "}
            &mdash; every row, what happened to it, and why.
          </span>
        </p>
      ) : null}
    </>
  );
}

/**
 * Not async: `params`, the session and the batch all stream in behind one
 * boundary, so this segment keeps a static shell like the rest of the admin.
 */
export default function ImportBatchPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <Suspense
        fallback={
          <div className="h-64 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <BatchDetail params={params} />
      </Suspense>
    </div>
  );
}
