import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { getOrderForAdmin } from "@/lib/orders-admin";
import { PackingSlip } from "@/components/admin/packing-slip";
import { PrintButton } from "@/components/admin/print-button";

type Props = PageProps<"/admin/orders/[number]/slip">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { number } = await params;
  return {
    title: `Packing slip ${number}`,
    robots: { index: false, follow: false },
  };
}

/**
 * The piece of paper that goes in the box.
 *
 * Deliberately outside the (shell) group: a packing slip with the admin
 * sidebar in the markup is a packing slip that prints the admin sidebar. This
 * route gets the root layout only, so the page *is* the sheet, and the one
 * screen-only element -- the toolbar -- carries `print:hidden`.
 */
export default function PackingSlipPage({ params }: Props) {
  return (
    <div className="min-h-full bg-zinc-100 p-4 print:bg-white print:p-0 dark:bg-zinc-950 print:dark:bg-white">
      {/* `@page` has no Tailwind equivalent, and without it the browser prints
          its own header, footer and a half-inch of margin on every side. */}
      <style>{"@page { size: A4; margin: 12mm; }"}</style>

      <Suspense
        fallback={
          <div className="mx-auto h-[60vh] max-w-[210mm] animate-pulse rounded-lg bg-white dark:bg-zinc-900" />
        }
      >
        <Slip params={params} />
      </Suspense>
    </div>
  );
}

async function Slip({ params }: { params: Props["params"] }) {
  await requireAdmin();

  const { number } = await params;
  const [order, settings] = await Promise.all([
    getOrderForAdmin(number),
    getSettings(),
  ]);

  if (!order) notFound();

  return (
    <>
      <div className="mx-auto mb-4 flex max-w-[210mm] flex-wrap items-center justify-between gap-3 print:hidden">
        <Link
          href={`/admin/orders/${order.number}`}
          className="text-sm text-zinc-600 underline underline-offset-2 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
        >
          &larr; Back to {order.number}
        </Link>
        <div className="flex items-center gap-3">
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            Ctrl/Cmd+P prints this page
          </span>
          <PrintButton className="inline-flex items-center justify-center rounded-md bg-zinc-900 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900" />
        </div>
      </div>

      <PackingSlip order={order} settings={settings} />
    </>
  );
}
