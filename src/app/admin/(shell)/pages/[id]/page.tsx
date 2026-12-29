import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { Card } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { PageForm } from "../page-form";
import { deletePageAction, updatePageAction } from "../actions";

export const metadata: Metadata = { title: "Edit page" };

export default function EditCmsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <Link
        href="/admin/pages"
        className="text-sm text-zinc-500 hover:underline dark:text-zinc-400"
      >
        Back to pages
      </Link>

      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <PageEditor params={params} />
      </Suspense>
    </div>
  );
}

async function PageEditor({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();

  const { id } = await params;
  const page = await prisma.page.findUnique({
    where: { id },
    select: {
      id: true,
      slug: true,
      title: true,
      body: true,
      seoTitle: true,
      seoDesc: true,
      isPublished: true,
    },
  });

  if (!page) notFound();

  return (
    <>
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          {page.title}
        </h1>
        {page.isPublished ? (
          <Link
            href={`/p/${page.slug}`}
            className="text-sm text-zinc-500 hover:underline dark:text-zinc-400"
          >
            View on the storefront
          </Link>
        ) : (
          <span className="text-sm text-zinc-500 dark:text-zinc-400">
            Not published, so it has no public URL yet.
          </span>
        )}
      </header>

      <Card>
        <PageForm
          action={updatePageAction.bind(null, page.id)}
          initial={{
            title: page.title,
            slug: page.slug,
            body: page.body,
            seoTitle: page.seoTitle ?? "",
            seoDesc: page.seoDesc ?? "",
            isPublished: page.isPublished,
          }}
          submitLabel="Save changes"
        />
      </Card>

      <Card
        title="Delete page"
        description="Any link to this URL will stop working. Unpublishing keeps the text and takes it off the storefront."
      >
        <form action={deletePageAction.bind(null, page.id)}>
          <SubmitButton
            variant="danger"
            pendingLabel="Deleting..."
            confirm={`Delete "${page.title}"?`}
          >
            Delete page
          </SubmitButton>
        </form>
      </Card>
    </>
  );
}
