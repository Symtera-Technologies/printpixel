import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { Card } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { CategoryForm } from "../category-form";
import { CategoryIconForm } from "../icon-form";
import {
  deleteCategoryAction,
  updateCategoryAction,
  uploadCategoryIconAction,
} from "../actions";

export const metadata: Metadata = { title: "Edit category" };

export default function EditCategoryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <Link
        href="/admin/categories"
        className="text-sm text-zinc-500 hover:underline dark:text-zinc-400"
      >
        Back to categories
      </Link>

      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <CategoryEditor params={params} />
      </Suspense>
    </div>
  );
}

async function CategoryEditor({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdmin();

  const { id } = await params;
  const category = await prisma.category.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      isActive: true,
      imagePath: true,
      position: true,
      _count: { select: { products: true } },
    },
  });

  if (!category) notFound();

  const productCount = category._count.products;
  const deleteWithId = deleteCategoryAction.bind(null, category.id);

  return (
    <>
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          {category.name}
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          {productCount === 1
            ? "1 product in this category."
            : `${productCount} products in this category.`}
        </p>
      </header>

      <Card>
        <CategoryForm
          action={updateCategoryAction.bind(null, category.id)}
          initial={{
            name: category.name,
            slug: category.slug,
            description: category.description ?? "",
            isActive: category.isActive,
            position: category.position,
          }}
          submitLabel="Save changes"
        />
      </Card>

      <Card
        title="Home-page icon"
        description="Shown in the round category row on the home page. Categories without an icon fall back to their initial."
      >
        <div className="flex flex-wrap items-start gap-5">
          <span className="relative block size-20 shrink-0 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
            {category.imagePath ? (
              <Image
                src={category.imagePath}
                alt=""
                fill
                sizes="80px"
                className="object-cover"
              />
            ) : (
              <span className="flex h-full items-center justify-center text-xl font-semibold text-zinc-400">
                {category.name.slice(0, 1).toUpperCase()}
              </span>
            )}
          </span>
          <div className="min-w-56 flex-1">
            <CategoryIconForm
              action={uploadCategoryIconAction.bind(null, category.id)}
              hasIcon={Boolean(category.imagePath)}
            />
          </div>
        </div>
      </Card>

      <Card
        title="Delete category"
        description={
          productCount > 0
            ? `${productCount} product(s) will become uncategorised. They are not deleted.`
            : "This category has no products."
        }
      >
        <form action={deleteWithId}>
          <SubmitButton
            variant="danger"
            pendingLabel="Deleting..."
            confirm={
              productCount > 0
                ? `Delete "${category.name}"? ${productCount} product(s) will become uncategorised.`
                : `Delete "${category.name}"?`
            }
          >
            Delete category
          </SubmitButton>
        </form>
      </Card>
    </>
  );
}
