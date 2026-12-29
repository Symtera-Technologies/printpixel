import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings";
import { Card } from "@/components/ui/form";
import { createProductAction } from "../actions";
import { NewProductForm } from "./new-product-form";

export const metadata: Metadata = { title: "New product" };

export default function NewProductPage() {
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-6">
      <Link
        href="/admin/products"
        className="text-sm text-zinc-500 hover:underline dark:text-zinc-400"
      >
        Back to products
      </Link>

      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          New product
        </h1>
      </header>

      <Suspense
        fallback={
          <div className="h-80 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <Form />
      </Suspense>
    </div>
  );
}

async function Form() {
  await requireAdmin();

  const [categories, settings] = await Promise.all([
    prisma.category.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    getSettings(),
  ]);

  return (
    <Card>
      <NewProductForm
        action={createProductAction}
        categories={categories}
        currency={settings.currency}
      />
    </Card>
  );
}
