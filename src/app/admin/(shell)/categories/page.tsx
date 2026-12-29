import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { Badge, Card, EmptyState } from "@/components/ui/form";
import { CategoryForm } from "./category-form";
import { createCategoryAction } from "./actions";

export const metadata: Metadata = { title: "Categories" };

export default function CategoriesPage() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          Categories
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Group products for the storefront navigation.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <Suspense
          fallback={
            <div className="h-64 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
          }
        >
          <CategoryTable />
        </Suspense>

        <Card
          title="New category"
          description="It appears on the storefront once it has products."
        >
          <CategoryForm action={createCategoryAction} submitLabel="Create" />
        </Card>
      </div>
    </div>
  );
}

async function CategoryTable() {
  await requireAdmin();

  const categories = await prisma.category.findMany({
    orderBy: [{ position: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      slug: true,
      imagePath: true,
      position: true,
      isActive: true,
      _count: { select: { products: true } },
    },
  });

  if (categories.length === 0) {
    return (
      <Card>
        <EmptyState>
          No categories yet. Create the first one on the right.
        </EmptyState>
      </Card>
    );
  }

  return (
    <Card className="overflow-hidden p-0">
      <table className="w-full text-sm">
        <thead className="border-b border-zinc-200 bg-zinc-50 text-left dark:border-zinc-800 dark:bg-zinc-950">
          <tr>
            <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
              <span className="sr-only">Icon</span>
            </th>
            <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
              Name
            </th>
            <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
              Products
            </th>
            <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
              Visibility
            </th>
            <th className="px-4 py-2.5 text-right font-medium text-zinc-600 dark:text-zinc-400">
              Position
            </th>
          </tr>
        </thead>
        <tbody>
          {categories.map((category) => (
            <tr
              key={category.id}
              className="border-b border-zinc-100 last:border-0 dark:border-zinc-800"
            >
              <td className="py-3 pl-4">
                <span className="relative block size-9 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                  {category.imagePath ? (
                    <Image
                      src={category.imagePath}
                      alt=""
                      fill
                      sizes="36px"
                      className="object-cover"
                    />
                  ) : null}
                </span>
              </td>
              <td className="px-4 py-3">
                <Link
                  href={`/admin/categories/${category.id}`}
                  className="font-medium text-zinc-900 hover:underline dark:text-zinc-100"
                >
                  {category.name}
                </Link>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  /{category.slug}
                </p>
              </td>
              <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                {category._count.products}
              </td>
              <td className="px-4 py-3">
                {category.isActive ? (
                  <Badge tone="green">Visible</Badge>
                ) : (
                  <Badge>Hidden</Badge>
                )}
              </td>
              <td className="px-4 py-3 text-right text-zinc-600 dark:text-zinc-400">
                {category.position}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
