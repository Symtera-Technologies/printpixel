import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { Badge, Card, EmptyState } from "@/components/ui/form";
import { BrandForm } from "./brand-form";
import { createBrandAction } from "./actions";

export const metadata: Metadata = { title: "Brands" };

export default function BrandsPage() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          Brands
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Who made the things you sell. A product can have one, and gets a
          brand page, a catalogue filter and a brand in its search markup.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <Suspense
          fallback={
            <div className="h-64 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
          }
        >
          <BrandTable />
        </Suspense>

        <Card
          title="New brand"
          description="It appears on the storefront once a product points at it."
        >
          <BrandForm action={createBrandAction} submitLabel="Create" />
        </Card>
      </div>
    </div>
  );
}

async function BrandTable() {
  await requireAdmin();

  const brands = await prisma.brand.findMany({
    orderBy: [{ position: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      slug: true,
      logoPath: true,
      position: true,
      isActive: true,
      _count: { select: { products: true } },
    },
  });

  if (brands.length === 0) {
    return (
      <Card>
        <EmptyState>
          No brands yet. Create the first one on the right, then pick it on a
          product.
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
              <span className="sr-only">Logo</span>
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
          {brands.map((brand) => (
            <tr
              key={brand.id}
              className="border-b border-zinc-100 last:border-0 dark:border-zinc-800"
            >
              <td className="py-3 pl-4">
                <span className="relative block size-9 overflow-hidden rounded-md bg-zinc-100 dark:bg-zinc-800">
                  {brand.logoPath ? (
                    <Image
                      src={brand.logoPath}
                      alt=""
                      fill
                      sizes="36px"
                      className="object-contain p-0.5"
                      unoptimized
                    />
                  ) : null}
                </span>
              </td>
              <td className="px-4 py-3">
                <Link
                  href={`/admin/brands/${brand.id}`}
                  className="font-medium text-zinc-900 hover:underline dark:text-zinc-100"
                >
                  {brand.name}
                </Link>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  /brand/{brand.slug}
                </p>
              </td>
              <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                {brand._count.products}
              </td>
              <td className="px-4 py-3">
                {brand.isActive ? (
                  <Badge tone="green">Visible</Badge>
                ) : (
                  <Badge>Hidden</Badge>
                )}
              </td>
              <td className="px-4 py-3 text-right text-zinc-600 dark:text-zinc-400">
                {brand.position}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
