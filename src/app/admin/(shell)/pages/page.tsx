import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { Badge, Card, EmptyState } from "@/components/ui/form";
import { PageForm } from "./page-form";
import { createPageAction } from "./actions";

export const metadata: Metadata = { title: "Pages" };

export default function AdminPagesPage() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          Pages
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          The written pages behind /p/slug. Published ones are linked in the
          storefront footer.
        </p>
      </header>

      <Suspense
        fallback={
          <div className="h-64 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <PageTable />
      </Suspense>

      <Card
        title="New page"
        description="Save it as a draft first if it is not ready to be linked."
      >
        <PageForm action={createPageAction} submitLabel="Create page" />
      </Card>
    </div>
  );
}

async function PageTable() {
  await requireAdmin();

  const pages = await prisma.page.findMany({
    orderBy: [{ isPublished: "desc" }, { title: "asc" }],
    select: {
      id: true,
      slug: true,
      title: true,
      isPublished: true,
      updatedAt: true,
    },
  });

  if (pages.length === 0) {
    return (
      <Card>
        <EmptyState>No pages yet. Write the first one below.</EmptyState>
      </Card>
    );
  }

  return (
    <Card className="overflow-hidden p-0">
      <table className="w-full text-sm">
        <thead className="border-b border-zinc-200 bg-zinc-50 text-left dark:border-zinc-800 dark:bg-zinc-950">
          <tr>
            <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
              Title
            </th>
            <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
              Status
            </th>
            <th className="px-4 py-2.5 text-right font-medium text-zinc-600 dark:text-zinc-400">
              Updated
            </th>
          </tr>
        </thead>
        <tbody>
          {pages.map((page) => (
            <tr
              key={page.id}
              className="border-b border-zinc-100 last:border-0 dark:border-zinc-800"
            >
              <td className="px-4 py-3">
                <Link
                  href={`/admin/pages/${page.id}`}
                  className="font-medium text-zinc-900 hover:underline dark:text-zinc-100"
                >
                  {page.title}
                </Link>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  /p/{page.slug}
                </p>
              </td>
              <td className="px-4 py-3">
                {page.isPublished ? (
                  <Badge tone="green">Published</Badge>
                ) : (
                  <Badge>Draft</Badge>
                )}
              </td>
              <td className="px-4 py-3 text-right text-xs text-zinc-500 dark:text-zinc-400">
                {page.updatedAt.toISOString().slice(0, 10)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
