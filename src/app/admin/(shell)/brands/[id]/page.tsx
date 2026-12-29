import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { Card } from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { BrandForm, BrandLogoForm } from "../brand-form";
import {
  deleteBrandAction,
  updateBrandAction,
  uploadBrandLogoAction,
} from "../actions";

export const metadata: Metadata = { title: "Edit brand" };

export default function EditBrandPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <Link
        href="/admin/brands"
        className="text-sm text-zinc-500 hover:underline dark:text-zinc-400"
      >
        Back to brands
      </Link>

      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <BrandEditor params={params} />
      </Suspense>
    </div>
  );
}

async function BrandEditor({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();

  const { id } = await params;
  const brand = await prisma.brand.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      website: true,
      isActive: true,
      logoPath: true,
      position: true,
      _count: { select: { products: true } },
    },
  });

  if (!brand) notFound();

  const productCount = brand._count.products;
  const deleteWithId = deleteBrandAction.bind(null, brand.id);

  return (
    <>
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          {brand.name}
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          {productCount === 1
            ? "1 product carries this brand."
            : `${productCount} products carry this brand.`}{" "}
          <Link
            href={`/brand/${brand.slug}`}
            className="underline hover:text-zinc-900 dark:hover:text-zinc-100"
          >
            View the brand page
          </Link>
          .
        </p>
      </header>

      <Card>
        <BrandForm
          action={updateBrandAction.bind(null, brand.id)}
          initial={{
            name: brand.name,
            slug: brand.slug,
            description: brand.description ?? "",
            website: brand.website ?? "",
            isActive: brand.isActive,
            position: brand.position,
          }}
          submitLabel="Save changes"
        />
      </Card>

      <Card
        title="Logo"
        description="Shown on the brand page and in this list. Brands without one simply have no logo; nothing falls back to an initial."
      >
        <div className="flex flex-wrap items-start gap-5">
          <span className="relative block size-20 shrink-0 overflow-hidden rounded-xl bg-zinc-100 dark:bg-zinc-800">
            {brand.logoPath ? (
              <Image
                src={brand.logoPath}
                alt=""
                fill
                sizes="80px"
                className="object-contain p-1.5"
                unoptimized
              />
            ) : (
              <span className="flex h-full items-center justify-center text-xl font-semibold text-zinc-400">
                {brand.name.slice(0, 1).toUpperCase()}
              </span>
            )}
          </span>
          <div className="min-w-56 flex-1">
            <BrandLogoForm
              action={uploadBrandLogoAction.bind(null, brand.id)}
              hasLogo={Boolean(brand.logoPath)}
            />
          </div>
        </div>
      </Card>

      <Card
        title="Delete brand"
        description={
          productCount > 0
            ? `${productCount} product(s) will lose their brand. They are not deleted and stay on sale.`
            : "No product carries this brand."
        }
      >
        <form action={deleteWithId}>
          <SubmitButton
            variant="danger"
            pendingLabel="Deleting..."
            confirm={
              productCount > 0
                ? `Delete "${brand.name}"? ${productCount} product(s) will lose their brand.`
                : `Delete "${brand.name}"?`
            }
          >
            Delete brand
          </SubmitButton>
        </form>
      </Card>
    </>
  );
}
