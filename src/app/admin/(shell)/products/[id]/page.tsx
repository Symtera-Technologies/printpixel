import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings";
import { getOrderLimits } from "@/lib/limits";
import { toMajor } from "@/lib/money";
import {
  Badge,
  Card,
  EmptyState,
  inputClass,
  secondaryButtonClass,
} from "@/components/ui/form";
import { AdminTabs } from "@/components/admin/tabs";
import { SubmitButton } from "@/components/ui/submit-button";
import {
  addProductOptionAction,
  deleteProductAction,
  duplicateProductAction,
  deleteProductImageAction,
  deleteProductOptionAction,
  moveProductImageAction,
  saveCustomisationAction,
  saveImageAltAction,
  savePriceBreaksAction,
  saveVariantsAction,
  updateProductDetailsAction,
  uploadProductImagesAction,
} from "../actions";
import { ProductDetailsForm } from "./details-form";
import { CustomisationForm } from "./customisation-form";
import { PriceBreaksForm } from "./price-breaks-form";
import { UploadImagesForm } from "./upload-images-form";
import { AddOptionForm } from "./add-option-form";
import { VariantsForm, type VariantRow } from "./variants-form";

export const metadata: Metadata = { title: "Edit product" };

export default function EditProductPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <Link
        href="/admin/products"
        className="text-sm text-zinc-500 hover:underline dark:text-zinc-400"
      >
        Back to products
      </Link>

      <Suspense
        fallback={
          <div className="h-screen animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <ProductEditor params={params} />
      </Suspense>
    </div>
  );
}

async function ProductEditor({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();

  const { id } = await params;

  const [product, categories, brands, settings, limits] = await Promise.all([
    prisma.product.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        slug: true,
        shortDesc: true,
        description: true,
        status: true,
        isFeatured: true,
        categories: {
          select: { categoryId: true },
          orderBy: { position: "asc" },
        },
        brandId: true,
        seoTitle: true,
        seoDesc: true,
        headlineColor: true,
        totalStock: true,
        trackInventory: true,
        maxPerOrder: true,
        minOrderQty: true,
        priceBreaks: {
          orderBy: { minQty: "asc" },
          select: { minQty: true, percentOff: true },
        },
        mockup: true,
        printAreas: {
          orderBy: { position: "asc" },
          select: {
            id: true,
            side: true,
            name: true,
            x: true,
            y: true,
            w: true,
            h: true,
          },
        },
        images: {
          orderBy: { position: "asc" },
          select: { id: true, path: true, alt: true },
        },
        options: {
          orderBy: { position: "asc" },
          select: {
            id: true,
            name: true,
            values: {
              orderBy: { position: "asc" },
              select: { id: true, value: true },
            },
          },
        },
        variants: {
          orderBy: { position: "asc" },
          select: {
            id: true,
            label: true,
            sku: true,
            priceMinor: true,
            compareAtMinor: true,
            costMinor: true,
            stock: true,
            lowStockAt: true,
            isActive: true,
          },
        },
      },
    }),
    prisma.category.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    // Hidden brands included: a product may legitimately sit on a brand that
    // is not on the storefront yet, and the picker is where that is decided.
    prisma.brand.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    getSettings(),
    getOrderLimits(),
  ]);

  if (!product) notFound();

  const variantRows: VariantRow[] = product.variants.map((variant) => ({
    id: variant.id,
    label: variant.label,
    sku: variant.sku,
    price: toMajor(variant.priceMinor).toFixed(2),
    compareAt:
      variant.compareAtMinor === null
        ? ""
        : toMajor(variant.compareAtMinor).toFixed(2),
    // Blank, not "0.00", when no cost is recorded: the field has to be able to
    // say "nobody has entered this" or the first save would write a zero cost
    // for every variant on the product.
    cost:
      variant.costMinor === null ? "" : toMajor(variant.costMinor).toFixed(2),
    stock: variant.stock,
    lowStockAt: variant.lowStockAt,
    isActive: variant.isActive,
  }));

  const saveAlt = saveImageAltAction.bind(null, product.id);

  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
            {product.name}
          </h1>
          <p className="mt-1 font-mono text-xs text-zinc-500 dark:text-zinc-400">
            /products/{product.slug}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {/* In the header rather than in a tab: the reason to duplicate a
              product is that you are looking at the one you want another of,
              and that is this screen's whole job. */}
          <form action={duplicateProductAction.bind(null, product.id)}>
            <SubmitButton variant="secondary" pendingLabel="Copying...">
              Duplicate
            </SubmitButton>
          </form>
          {!product.trackInventory ? (
            <Badge tone="green">Made to order</Badge>
          ) : product.totalStock === 0 ? (
            <Badge tone="red">Sold out</Badge>
          ) : null}
          {product.status === "PUBLISHED" ? (
            <Badge tone="green">Published</Badge>
          ) : product.status === "DRAFT" ? (
            <Badge tone="amber">Draft</Badge>
          ) : (
            <Badge>Archived</Badge>
          )}
        </div>
      </header>

      <AdminTabs
        tabs={[
          {
            id: "details",
            label: "Details",
            content: (
              <>
                <Card title="Details">
                  <ProductDetailsForm
                    action={updateProductDetailsAction.bind(null, product.id)}
                    categories={categories}
                    brands={brands}
                    initial={{
                      name: product.name,
                      slug: product.slug,
                      shortDesc: product.shortDesc ?? "",
                      description: product.description ?? "",
                      status: product.status,
                      isFeatured: product.isFeatured,
                      // Position 0 is the main one; the rest fill the "Also in" boxes.
                      categoryId: product.categories[0]?.categoryId ?? "",
                      extraCategoryIds: product.categories
                        .slice(1)
                        .map((membership) => membership.categoryId),
                      brandId: product.brandId ?? "",
                      seoTitle: product.seoTitle ?? "",
                      seoDesc: product.seoDesc ?? "",
                      headlineColor: product.headlineColor ?? "",
                      trackInventory: product.trackInventory,
                      maxPerOrder: product.maxPerOrder,
                    }}
                  />
                </Card>
              </>
            ),
          },
          {
            id: "images",
            label: "Images",
            content: (
              <>
                <Card
                  title="Images"
                  description="The first image is used on product cards."
                >
                  <div className="flex flex-col gap-4">
                    <UploadImagesForm
                      action={uploadProductImagesAction.bind(null, product.id)}
                    />

                    {product.images.length === 0 ? (
                      <EmptyState>No images yet.</EmptyState>
                    ) : (
                      <ul className="flex flex-col gap-2">
                        {product.images.map((image, index) => (
                          <li key={image.id}>
                            {/* One form per image. The extra buttons use formAction to
                      reach a different Server Action without nesting forms. */}
                            <form
                              action={saveAlt}
                              className="flex flex-wrap items-center gap-3 rounded-lg border border-zinc-200 p-2 dark:border-zinc-800"
                            >
                              <input
                                type="hidden"
                                name="imageId"
                                value={image.id}
                              />
                              <Image
                                src={image.path}
                                alt={image.alt ?? ""}
                                width={48}
                                height={48}
                                className="size-12 shrink-0 rounded-md bg-zinc-100 object-cover dark:bg-zinc-800"
                              />
                              <input
                                name={`alt-${image.id}`}
                                defaultValue={image.alt ?? ""}
                                placeholder="Alt text for screen readers"
                                maxLength={200}
                                aria-label="Alt text"
                                className={`${inputClass} min-w-40 flex-1`}
                              />
                              <div className="flex gap-1.5">
                                <SubmitButton variant="secondary">
                                  Save
                                </SubmitButton>
                                <button
                                  type="submit"
                                  formAction={moveProductImageAction.bind(
                                    null,
                                    image.id,
                                    "up",
                                  )}
                                  disabled={index === 0}
                                  aria-label="Move image earlier"
                                  className={`${secondaryButtonClass} px-2`}
                                >
                                  Up
                                </button>
                                <button
                                  type="submit"
                                  formAction={moveProductImageAction.bind(
                                    null,
                                    image.id,
                                    "down",
                                  )}
                                  disabled={index === product.images.length - 1}
                                  aria-label="Move image later"
                                  className={`${secondaryButtonClass} px-2`}
                                >
                                  Down
                                </button>
                                <button
                                  type="submit"
                                  formAction={deleteProductImageAction.bind(
                                    null,
                                    image.id,
                                  )}
                                  aria-label="Delete image"
                                  className={`${secondaryButtonClass} px-2 text-red-700 dark:text-red-300`}
                                >
                                  Delete
                                </button>
                              </div>
                            </form>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </Card>
              </>
            ),
          },
          {
            id: "options",
            label: "Options",
            content: (
              <>
                <Card
                  title="Options"
                  description="Each option multiplies the variants below. Three axes maximum."
                >
                  <div className="flex flex-col gap-4">
                    {product.options.length === 0 ? (
                      <EmptyState>
                        No options. This product has a single Default variant.
                      </EmptyState>
                    ) : (
                      <ul className="flex flex-col gap-2">
                        {product.options.map((option) => (
                          <li
                            key={option.id}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-800"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                                {option.name}
                              </p>
                              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                                {option.values
                                  .map((value) => value.value)
                                  .join(", ")}
                              </p>
                            </div>
                            <form
                              action={deleteProductOptionAction.bind(
                                null,
                                option.id,
                              )}
                            >
                              <SubmitButton
                                variant="danger"
                                pendingLabel="Removing..."
                                confirm={`Remove the "${option.name}" option? Variants will be regenerated and any stock held only on removed combinations is lost.`}
                              >
                                Remove
                              </SubmitButton>
                            </form>
                          </li>
                        ))}
                      </ul>
                    )}

                    <div className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
                      <AddOptionForm
                        action={addProductOptionAction.bind(null, product.id)}
                      />
                    </div>
                  </div>
                </Card>
              </>
            ),
          },
          {
            id: "variants",
            label: "Variants",
            content: (
              <>
                <Card
                  title="Variants"
                  description="Price and stock live here. New variants start at zero stock."
                >
                  {variantRows.length === 0 ? (
                    <EmptyState>No variants.</EmptyState>
                  ) : (
                    <VariantsForm
                      action={saveVariantsAction.bind(null, product.id)}
                      variants={variantRows}
                      currency={settings.currency}
                    />
                  )}
                </Card>
                <Card
                  title="Bulk pricing"
                  description="Take a percentage off every unit when an order reaches a quantity. It applies to every variant, and every line of this product in a cart counts together. Leave a row empty to not use it."
                >
                  <PriceBreaksForm
                    action={savePriceBreaksAction.bind(null, product.id)}
                    breaks={product.priceBreaks}
                  />
                </Card>
              </>
            ),
          },
          {
            id: "customisation",
            label: "Customisation",
            content: (
              <Card
                title="Customisation"
                description="How this product is ordered as a print job: the smallest run, and where a shopper's artwork can go."
              >
                <CustomisationForm
                  action={saveCustomisationAction.bind(null, product.id)}
                  initial={{
                    minOrderQty: product.minOrderQty,
                    mockup: product.mockup ?? "",
                    areas: product.printAreas,
                  }}
                  maxPerOrder={product.maxPerOrder}
                  lineLimit={limits.maxUnitsPerLine}
                />
              </Card>
            ),
          },
          {
            id: "delete",
            label: "Delete",
            content: (
              <>
                <Card
                  title="Delete product"
                  description="Order history keeps its own copy of the name, SKU and price, so past orders stay readable."
                >
                  <form action={deleteProductAction.bind(null, product.id)}>
                    <SubmitButton
                      variant="danger"
                      pendingLabel="Deleting..."
                      confirm={`Delete "${product.name}" and all of its variants and images?`}
                    >
                      Delete product
                    </SubmitButton>
                  </form>
                </Card>
              </>
            ),
          },
        ]}
      />
    </>
  );
}
