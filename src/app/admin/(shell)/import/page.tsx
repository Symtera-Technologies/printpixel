import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireOwner } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { REST_SOURCE } from "@/lib/import/snapshot";
import { Badge, Card, EmptyState, FormMessage } from "@/components/ui/form";
import { ConnectForm } from "./connect-form";
import { UploadForm } from "./upload-form";

export const metadata: Metadata = { title: "Import" };

const STATUS_TONE: Record<string, "neutral" | "green" | "amber" | "red"> = {
  FETCHING: "amber",
  PENDING: "neutral",
  PREVIEWED: "amber",
  RUNNING: "amber",
  IMAGES: "amber",
  DONE: "green",
  FAILED: "red",
  CANCELLED: "neutral",
};

const UPLOAD_ERRORS: Record<string, string> = {
  owner: "Only an owner can import.",
  "too-big": "That file was too large to read. The limit is 25MB.",
  kind: "Choose whether the file holds products or orders.",
  file: "Choose a CSV file to upload.",
};

async function UploadError({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  if (!error) return null;
  return <FormMessage message={UPLOAD_ERRORS[error] ?? error} />;
}

async function BatchHistory() {
  await requireOwner();

  const batches = await prisma.importBatch.findMany({
    orderBy: { createdAt: "desc" },
    take: 25,
  });

  if (batches.length === 0) {
    return <EmptyState>Nothing has been imported yet.</EmptyState>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase text-zinc-500 dark:text-zinc-400">
          <tr>
            <th className="py-2 pr-4 font-medium">Shop or file</th>
            <th className="py-2 pr-4 font-medium">Holds</th>
            <th className="py-2 pr-4 font-medium">From</th>
            <th className="py-2 pr-4 font-medium">Status</th>
            <th className="py-2 pr-4 font-medium">Rows</th>
            <th className="py-2 font-medium">Started</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {batches.map((batch) => (
            <tr key={batch.id}>
              <td className="py-2 pr-4">
                <Link
                  href={`/admin/import/${batch.id}`}
                  className="font-medium text-zinc-900 underline-offset-2 hover:underline dark:text-zinc-50"
                >
                  {batch.filename}
                </Link>
              </td>
              <td className="py-2 pr-4 text-zinc-600 dark:text-zinc-400">
                {batch.kind === "products" ? "Products" : "Orders"}
              </td>
              <td className="py-2 pr-4 text-zinc-600 dark:text-zinc-400">
                {batch.source === REST_SOURCE ? "Connected" : "File"}
              </td>
              <td className="py-2 pr-4">
                <Badge tone={STATUS_TONE[batch.status] ?? "neutral"}>
                  {batch.status}
                </Badge>
              </td>
              <td className="py-2 pr-4 text-zinc-600 dark:text-zinc-400">
                {batch.doneRows}/{batch.totalRows}
              </td>
              <td className="py-2 text-zinc-600 dark:text-zinc-400">
                {batch.createdAt.toISOString().slice(0, 16).replace("T", " ")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Not async, and nothing is awaited at the top level: the session, the URL and
 * the batch list each stream in behind their own boundary, so this segment
 * keeps a static shell like the rest of the admin.
 */
export default function ImportPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          Import from WooCommerce
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Bring a catalogue and its order history across from a WordPress
          shop, either by connecting to it or from a file it exported. You will
          see exactly what is going to happen before anything is written, and
          get a list of whatever did not come across.
        </p>
      </header>

      <Suspense fallback={null}>
        <UploadError searchParams={searchParams} />
      </Suspense>

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <Card title="Recent imports">
          <Suspense
            fallback={
              <div className="h-40 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800" />
            }
          >
            <BatchHistory />
          </Suspense>
        </Card>

        <div className="flex flex-col gap-6">
          <Card
            title="Connect to WordPress"
            description="Read the shop directly. Products first, then orders."
          >
            <ConnectForm />
          </Card>

          <Card
            title="Or upload a file"
            description="For a shop that is already offline."
          >
            <UploadForm />
          </Card>
        </div>
      </div>
    </div>
  );
}
