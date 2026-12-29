"use server";

import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin, requireOwner } from "@/lib/auth";
import { recordActivity } from "@/lib/activity";
import { prisma } from "@/lib/prisma";
import { TAGS } from "@/lib/cache-tags";
import { uniqueProductSlug } from "@/lib/slug";
import { toMajor } from "@/lib/money";
import {
  BULK_PRODUCT_LIMIT,
  bulkProducts,
  saveProductCustomisation,
  type ProductBulkOp,
} from "@/lib/products-admin";
import { getMockup } from "@/lib/mockups";
import { syncProductRollup } from "@/lib/rollup";
import { syncVariantsForProduct } from "@/lib/variants";
import { isRichTextEmpty, sanitizeRichText } from "@/lib/rich-text";

/** `<p></p>` from a cleared field is not content; store nothing instead. */
const emptyToNull = (html: string): string | null =>
  isRichTextEmpty(html) ? null : html;
import {
  UploadError,
  copyStoredImage,
  deleteUploadedImage,
  saveProductImage,
} from "@/lib/uploads";
import {
  CustomisationSchema,
  ImageAltSchema,
  OptionSchema,
  PriceBreaksSchema,
  PRICE_BREAK_LIMIT,
  ProductCreateSchema,
  ProductDetailsSchema,
  VariantRowSchema,
  PRINT_AREA_LIMIT,
  defaultPrintAreas,
  fieldErrors,
  minExceedsMax,
} from "@/lib/validation";
import {
  failed,
  succeeded,
  type ActionState,
} from "@/lib/action-state";

/** Storefront caches that any product change can affect. */
function invalidateProduct(slug: string): void {
  updateTag(TAGS.products);
  updateTag(TAGS.product(slug));
}

async function productSlugOrNull(id: string): Promise<string | null> {
  const product = await prisma.product.findUnique({
    where: { id },
    select: { slug: true },
  });
  return product?.slug ?? null;
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "P2002";
}

// ------------------------------------------------------------------- create

/**
 * The category rows to store for a product, main one first.
 *
 * The main category is a separate control rather than "whichever was ticked
 * first", because position 0 is what the breadcrumb and the Product JSON-LD
 * read: leaving it to tick order would have let a product's breadcrumb change
 * because somebody re-saved the form. Deduped, so ticking the main one again
 * under "Also in" is harmless rather than a duplicate-key error.
 */
function categoryMemberships(
  mainId: string | null,
  extraIds: string[],
): { categoryId: string; position: number }[] {
  const ordered = [mainId, ...extraIds].filter(
    (id): id is string => typeof id === "string" && id !== "",
  );

  return [...new Set(ordered)].map((categoryId, position) => ({
    categoryId,
    position,
  }));
}

export async function createProductAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const parsed = ProductCreateSchema.safeParse({
    name: String(formData.get("name") ?? ""),
    categoryId: String(formData.get("categoryId") ?? "") || null,
    price: String(formData.get("price") ?? ""),
    stock: String(formData.get("stock") ?? "0"),
    minOrderQty: String(formData.get("minOrderQty") ?? "1"),
    mockup: String(formData.get("mockup") ?? ""),
  });

  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  const { name, categoryId, price, stock, minOrderQty, mockup } = parsed.data;
  const slug = await uniqueProductSlug(name);

  // Products are born as drafts with a single "Default" variant. Options can be
  // added afterwards, which splits that variant into a matrix.
  const product = await prisma.product.create({
    data: {
      name,
      slug,
      status: "DRAFT",
      categories: { create: categoryMemberships(categoryId, []) },
      seoTitle: name,
      minOrderQty,
      mockup,
      // A mockup with nowhere to print is not customisable, so picking one
      // starts the product with that mockup's own areas. They are edited on
      // the next screen.
      printAreas: {
        create: defaultPrintAreas(mockup).map(
          ({ side, name: areaName, x, y, w, h }, position) => ({
            side,
            name: areaName,
            x,
            y,
            w,
            h,
            position,
          }),
        ),
      },
      variants: {
        create: {
          sku: slug.toUpperCase(),
          label: "Default",
          priceMinor: price,
          stock,
          position: 0,
        },
      },
    },
    select: { id: true },
  });

  await syncProductRollup(prisma, product.id);
  invalidateProduct(slug);
  await recordActivity({
    actor: admin,
    entity: "product",
    entityId: product.id,
    message: `Created the product "${name}" as a draft.`,
  });

  // Outside any try/catch: redirect() works by throwing.
  redirect(`/admin/products/${product.id}`);
}

// ------------------------------------------------------------------ details

export async function updateProductDetailsAction(
  id: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const previousSlug = await productSlugOrNull(id);
  if (!previousSlug) return failed("That product no longer exists.");

  const parsed = ProductDetailsSchema.safeParse({
    name: String(formData.get("name") ?? ""),
    slug: String(formData.get("slug") ?? ""),
    shortDesc: String(formData.get("shortDesc") ?? ""),
    description: String(formData.get("description") ?? ""),
    status: String(formData.get("status") ?? "DRAFT"),
    isFeatured: formData.get("isFeatured") === "on",
    categoryId: String(formData.get("categoryId") ?? "") || null,
    extraCategoryIds: formData.getAll("extraCategoryIds").map(String),
    brandId: String(formData.get("brandId") ?? "") || null,
    seoTitle: String(formData.get("seoTitle") ?? ""),
    seoDesc: String(formData.get("seoDesc") ?? ""),
    headlineColor: String(formData.get("headlineColor") ?? ""),
    trackInventory: formData.get("trackInventory") === "on",
    maxPerOrder: String(formData.get("maxPerOrder") ?? "0"),
  });

  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  const input = parsed.data;
  const nextSlug = await uniqueProductSlug(input.slug || input.name, id);

  const wasPublished = await prisma.product.findUnique({
    where: { id },
    select: { publishedAt: true, minOrderQty: true },
  });

  // The minimum is saved by the Customisation form, but this form can make it
  // unreachable just as easily, by lowering the ceiling underneath it.
  if (minExceedsMax(wasPublished?.minOrderQty ?? 1, input.maxPerOrder)) {
    return failed("Check the highlighted fields.", {
      maxPerOrder: `This product's minimum order is ${wasPublished?.minOrderQty}, so nobody could order it. Use ${wasPublished?.minOrderQty} or more, 0 for no maximum, or lower the minimum under Customisation first.`,
    });
  }

  await prisma.product.update({
    where: { id },
    data: {
      name: input.name,
      slug: nextSlug,
      // Sanitised on the way IN as well as on the way out. Storing only
      // markup we would be willing to render means a later renderer, a
      // report or an export cannot be the one place that forgot.
      shortDesc: emptyToNull(sanitizeRichText(input.shortDesc)),
      description: emptyToNull(sanitizeRichText(input.description)),
      status: input.status,
      isFeatured: input.isFeatured,
      // Replaced wholesale rather than diffed: the form posts the complete
      // set every time, so anything not in it was unticked. deleteMany runs
      // inside the same update, so there is no window where the product sits
      // in no category at all.
      categories: {
        deleteMany: {},
        create: categoryMemberships(input.categoryId, input.extraCategoryIds),
      },
      brandId: input.brandId,
      seoTitle: input.seoTitle || null,
      seoDesc: input.seoDesc || null,
      headlineColor: input.headlineColor || null,
      trackInventory: input.trackInventory,
      maxPerOrder: input.maxPerOrder,
      // Stamp the first publish; later edits keep the original date.
      publishedAt:
        input.status === "PUBLISHED"
          ? (wasPublished?.publishedAt ?? new Date())
          : null,
    },
  });

  invalidateProduct(previousSlug);
  if (nextSlug !== previousSlug) invalidateProduct(nextSlug);
  updateTag(TAGS.categories);
  // The brand's own page lists this product, and its count just moved.
  updateTag(TAGS.brands);

  // The status is named because it is the one field here that changes what a
  // visitor can see, and so the one worth finding in the log later.
  await recordActivity({
    actor: admin,
    entity: "product",
    entityId: id,
    message: `Edited "${input.name}" (${input.status.toLowerCase()}).`,
  });

  return succeeded("Product saved.");
}

export async function deleteProductAction(id: string): Promise<void> {
  // Owner-only: this cannot be undone from inside the admin.
  const admin = await requireOwner();

  const product = await prisma.product.findUnique({
    where: { id },
    select: { slug: true, name: true, images: { select: { path: true } } },
  });
  if (!product) redirect("/admin/products");

  // Images, options and variants cascade. OrderItem keeps its snapshot and its
  // variantId becomes NULL, so order history survives the deletion.
  await prisma.product.delete({ where: { id } });

  for (const image of product.images) {
    await deleteUploadedImage(image.path);
  }

  invalidateProduct(product.slug);
  updateTag(TAGS.categories);
  await recordActivity({
    actor: admin,
    // No entityId: the row is gone, so a link would be a dead end.
    entity: "product",
    message: `Deleted the product "${product.name}".`,
  });

  redirect("/admin/products");
}

// ------------------------------------------------------------ customisation

/**
 * Saves the Bulk pricing card: the product's quantity breaks, all of them at
 * once. The card always posts the same few rows, and one left empty is not a
 * break -- so saving it empty is how bulk pricing is switched off.
 *
 * Staff and owners both, like the prices on the Variants card beside it.
 */
export async function savePriceBreaksAction(
  productId: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { slug: true, name: true },
  });
  if (!product) return failed("That product no longer exists.");

  const column = (name: string) =>
    formData.getAll(name).map((value) => String(value).trim());
  const percents = column("percentOff");
  // `from` is the row's place on the card, so an error lands on the row it
  // was typed in once the empty ones have been dropped.
  const rows = column("minQty")
    .slice(0, PRICE_BREAK_LIMIT)
    .map((minQty, from) => ({ from, minQty, percentOff: percents[from] ?? "" }))
    .filter((row) => row.minQty !== "" || row.percentOff !== "");

  const parsed = PriceBreaksSchema.safeParse(
    rows.map(({ minQty, percentOff }) => ({ minQty, percentOff })),
  );
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const [key, message] of Object.entries(fieldErrors(parsed.error))) {
      const [at, field] = key.split(".");
      errors[`${rows[Number(at)]?.from}.${field}`] = message;
    }
    return failed("Check the highlighted boxes. Nothing was saved.", errors);
  }

  const breaks = [...parsed.data].sort((a, b) => a.minQty - b.minQty);
  await prisma.$transaction([
    prisma.priceBreak.deleteMany({ where: { productId } }),
    prisma.priceBreak.createMany({
      data: breaks.map((step) => ({ productId, ...step })),
    }),
  ]);
  invalidateProduct(product.slug);

  const summary = breaks
    .map((step) => `${step.percentOff}% off at ${step.minQty} or more`)
    .join(", ");
  await recordActivity({
    actor: admin,
    entity: "product",
    entityId: productId,
    message: summary
      ? `Set the bulk pricing of "${product.name}": ${summary}.`
      : `Removed the bulk pricing of "${product.name}".`,
  });
  return succeeded(
    summary ? `Bulk pricing saved: ${summary}.` : "Bulk pricing removed.",
  );
}

/**
 * The print-area table as posted: seven same-named inputs per row, read back
 * by position. Each is a text box, a select or a hidden input, so a row always
 * sends all seven and the lists stay in step.
 *
 * `from` is the row's place in the form, kept so an error can be shown against
 * the row it was typed in after a button has moved the rows around.
 */
function readAreaRows(formData: FormData) {
  const column = (name: string) => formData.getAll(name).map(String);
  const [ids, sides, names, xs, ys, ws, hs] = [
    "areaId",
    "areaSide",
    "areaName",
    "areaX",
    "areaY",
    "areaW",
    "areaH",
  ].map(column);

  // One past the limit is enough for the schema to say so.
  return ids.slice(0, PRINT_AREA_LIMIT + 1).map((id, from) => ({
    from,
    id,
    side: sides[from] ?? "",
    name: names[from] ?? "",
    x: xs[from] ?? "",
    y: ys[from] ?? "",
    w: ws[from] ?? "",
    h: hs[from] ?? "",
  }));
}

/**
 * Saves the Customisation card: the minimum, the mockup and the print areas.
 *
 * Every button on the card submits this one form and `op` says which was
 * pressed -- the bulk bars' trick, for the bulk bars' reason: the table can be
 * added to, trimmed and reordered with JavaScript off. So each of them saves
 * the whole card, the way Up and Down on the image list do.
 */
export async function saveCustomisationAction(
  productId: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { slug: true, name: true, maxPerOrder: true },
  });
  if (!product) return failed("That product no longer exists.");

  const mockupKey = String(formData.get("mockup") ?? "");
  const mockup = getMockup(mockupKey);
  const [op, target] = String(formData.get("op") ?? "").split(":");

  let areas: (Record<string, string | number> & { from: number })[] =
    readAreaRows(formData);
  const index = Number(target);
  const onRow = Number.isInteger(index) && index >= 0 && index < areas.length;
  const fresh = () =>
    defaultPrintAreas(mockupKey).map((area, from) => ({ ...area, from }));

  if (!mockup) {
    // No mockup, no artwork: areas with nothing to be drawn on mean nothing.
    areas = [];
  } else if (op === "defaults" || formData.get("areasFor") !== mockupKey) {
    // `areasFor` is the mockup the posted rows were drawn for. When it is not
    // the one being saved, the mockup was changed with scripting off, and the
    // rows are rectangles on a different drawing.
    areas = fresh();
  } else if (op === "add") {
    const side = mockup.sides[0];
    areas.push({
      id: "",
      side: side.key,
      ...side.areas[0],
      name: `Area ${areas.length + 1}`,
      from: areas.length,
    });
  } else if (op === "remove" && onRow) {
    areas.splice(index, 1);
  } else if ((op === "up" || op === "down") && onRow) {
    const other = op === "up" ? index - 1 : index + 1;
    if (other >= 0 && other < areas.length) {
      [areas[index], areas[other]] = [areas[other], areas[index]];
    }
  }

  const parsed = CustomisationSchema.safeParse({
    minOrderQty: String(formData.get("minOrderQty") ?? "1"),
    mockup: mockupKey,
    areas,
  });

  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const [key, message] of Object.entries(fieldErrors(parsed.error))) {
      const row = /^areas\.(\d+)\.(\w+)$/.exec(key);
      errors[row ? `areas.${areas[Number(row[1])].from}.${row[2]}` : key] =
        message;
    }
    return failed(
      errors.areas ?? "Check the highlighted fields. Nothing was saved.",
      errors,
    );
  }

  if (minExceedsMax(parsed.data.minOrderQty, product.maxPerOrder)) {
    return failed("Check the highlighted fields. Nothing was saved.", {
      minOrderQty: `This product's maximum per order is ${product.maxPerOrder}, so nobody could order it. Use ${product.maxPerOrder} or less, or raise the maximum under Details first.`,
    });
  }

  const { removed } = await saveProductCustomisation(productId, parsed.data);
  invalidateProduct(product.slug);

  const count = parsed.data.areas.length;
  await recordActivity({
    actor: admin,
    entity: "product",
    entityId: productId,
    message: `Saved the customisation of "${product.name}": minimum order ${parsed.data.minOrderQty}, ${mockup ? `${mockup.label} mockup` : "no mockup"}, ${count} print area${count === 1 ? "" : "s"}${removed > 0 ? ` (${removed} removed)` : ""}.`,
  });

  return succeeded("Customisation saved.");
}

// ---------------------------------------------------------------- duplicate

/**
 * A free SKU built from an existing one.
 *
 * SKUs are unique across the whole catalogue, not per product, so a duplicate
 * cannot keep them. `-COPY`, then `-COPY-2` and so on, which stays readable
 * and stays recognisable as a copy of the row it came from.
 */
async function freeSku(base: string): Promise<string> {
  const stem = `${base}-COPY`.slice(0, 180);

  for (let attempt = 0; attempt < 200; attempt += 1) {
    const candidate = attempt === 0 ? stem : `${stem}-${attempt + 1}`;
    const taken = await prisma.productVariant.findUnique({
      where: { sku: candidate },
      select: { id: true },
    });
    if (!taken) return candidate;
  }

  return `${stem}-${Date.now()}`;
}

/**
 * The whole product again, as a draft.
 *
 * Adding the fifth colour of the same shirt was twenty fields, six option
 * values and the photographs re-uploaded. This copies all of it and leaves
 * the admin on the copy with the name selected.
 *
 * What is deliberately NOT copied: the published state (a copy starts as a
 * draft, so a half-edited duplicate cannot appear in the shop), the featured
 * flag, the publish date, and the reviews with the rating they add up to --
 * those belong to the product customers actually bought.
 *
 * The images are copied as files, not as rows pointing at the same file:
 * deleting either product's picture deletes what is on disk, and sharing it
 * would leave the other one blank.
 */
export async function duplicateProductAction(id: string): Promise<void> {
  const admin = await requireAdmin();

  const source = await prisma.product.findUnique({
    where: { id },
    select: {
      name: true,
      shortDesc: true,
      description: true,
      headlineColor: true,
      brandId: true,
      seoTitle: true,
      seoDesc: true,
      trackInventory: true,
      maxPerOrder: true,
      minOrderQty: true,
      priceBreaks: { select: { minQty: true, percentOff: true } },
      mockup: true,
      printAreas: {
        orderBy: { position: "asc" },
        select: {
          side: true,
          name: true,
          x: true,
          y: true,
          w: true,
          h: true,
          position: true,
        },
      },
      categories: {
        orderBy: { position: "asc" },
        select: { categoryId: true, position: true },
      },
      images: {
        orderBy: { position: "asc" },
        select: { path: true, alt: true, position: true },
      },
      options: {
        orderBy: { position: "asc" },
        select: {
          name: true,
          position: true,
          values: {
            orderBy: { position: "asc" },
            select: { id: true, value: true, position: true },
          },
        },
      },
      variants: {
        orderBy: { position: "asc" },
        select: {
          sku: true,
          label: true,
          priceMinor: true,
          compareAtMinor: true,
          costMinor: true,
          stock: true,
          lowStockAt: true,
          isActive: true,
          position: true,
          optionValues: { select: { optionValueId: true } },
        },
      },
    },
  });
  if (!source) redirect("/admin/products");

  const name = `${source.name} (copy)`.slice(0, 200);
  const slug = await uniqueProductSlug(name);

  const copy = await prisma.product.create({
    data: {
      name,
      slug,
      shortDesc: source.shortDesc,
      description: source.description,
      headlineColor: source.headlineColor,
      // A copy is always a draft, whatever the original was.
      status: "DRAFT",
      isFeatured: false,
      publishedAt: null,
      brandId: source.brandId,
      seoTitle: source.seoTitle,
      seoDesc: source.seoDesc,
      trackInventory: source.trackInventory,
      maxPerOrder: source.maxPerOrder,
      // The fifth colour of the same shirt prints in the same places and in
      // the same runs. New rows, so editing the copy's areas leaves the
      // original's alone.
      minOrderQty: source.minOrderQty,
      mockup: source.mockup,
      printAreas: { create: source.printAreas },
      priceBreaks: { create: source.priceBreaks },
      categories: {
        create: source.categories.map((entry) => ({
          categoryId: entry.categoryId,
          position: entry.position,
        })),
      },
      options: {
        create: source.options.map((option) => ({
          name: option.name,
          position: option.position,
          values: {
            create: option.values.map((value) => ({
              value: value.value,
              position: value.position,
            })),
          },
        })),
      },
    },
    select: {
      id: true,
      options: {
        select: {
          name: true,
          values: { select: { id: true, value: true } },
        },
      },
    },
  });

  // The new option values have new ids, so each variant's membership has to be
  // re-pointed. Matched on (option name, value) because that pair is what the
  // option matrix means and it is unique within a product.
  const newValueId = new Map<string, string>();
  for (const option of copy.options) {
    for (const value of option.values) {
      newValueId.set(`${option.name}\u0000${value.value}`, value.id);
    }
  }
  const oldValueKey = new Map<string, string>();
  for (const option of source.options) {
    for (const value of option.values) {
      oldValueKey.set(value.id, `${option.name}\u0000${value.value}`);
    }
  }

  for (const variant of source.variants) {
    const links = variant.optionValues
      .map((link) => newValueId.get(oldValueKey.get(link.optionValueId) ?? ""))
      .filter((value): value is string => typeof value === "string");

    await prisma.productVariant.create({
      data: {
        productId: copy.id,
        sku: await freeSku(variant.sku),
        label: variant.label,
        priceMinor: variant.priceMinor,
        compareAtMinor: variant.compareAtMinor,
        costMinor: variant.costMinor,
        stock: variant.stock,
        lowStockAt: variant.lowStockAt,
        isActive: variant.isActive,
        position: variant.position,
        optionValues: {
          create: links.map((optionValueId) => ({ optionValueId })),
        },
      },
    });
  }

  for (const image of source.images) {
    const copied = await copyStoredImage(image.path, "products");
    // A picture whose file has gone is not a reason to refuse the duplicate.
    if (!copied) continue;

    await prisma.productImage.create({
      data: {
        productId: copy.id,
        path: copied,
        alt: image.alt,
        position: image.position,
      },
    });
  }

  await syncProductRollup(prisma, copy.id);
  invalidateProduct(slug);
  await recordActivity({
    actor: admin,
    entity: "product",
    entityId: copy.id,
    message: `Duplicated "${source.name}" as a draft.`,
  });

  redirect(`/admin/products/${copy.id}`);
}

// --------------------------------------------------------------------- bulk

/**
 * One move applied to the ticked products.
 *
 * Mirrors the order queue's bulk bar: one form, one action, and the operation
 * rides on the submit button so a form with no JavaScript can still offer five
 * of them. The rules live in lib/products-admin.ts, which is also what the
 * CSV export filters through.
 */
export async function bulkProductAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const ids = [
    ...new Set(
      formData
        .getAll("ids")
        .map((value) => String(value).trim())
        .filter(Boolean),
    ),
  ];
  if (ids.length === 0) {
    return failed("Tick the products you want to change first.");
  }
  if (ids.length > BULK_PRODUCT_LIMIT) {
    return failed(
      `${BULK_PRODUCT_LIMIT} products at a time at most. Narrow the filter and do it in batches.`,
    );
  }

  const op = String(formData.get("op") ?? "");
  const allowed: ProductBulkOp[] = [
    "PUBLISHED",
    "DRAFT",
    "ARCHIVED",
    "feature",
    "unfeature",
  ];
  if (!allowed.includes(op as ProductBulkOp)) {
    return failed("That is not something to do to a product.");
  }

  const result = await bulkProducts(ids, op as ProductBulkOp);
  if (result.changed === 0) return failed(result.message);

  updateTag(TAGS.products);
  for (const slug of result.slugs) updateTag(TAGS.product(slug));
  // Both listings print a product's categories and its brand's count.
  updateTag(TAGS.categories);
  updateTag(TAGS.brands);
  // The featured row is on the home page.
  updateTag(TAGS.home);

  await recordActivity({
    actor: admin,
    entity: "product",
    entityId: result.slugs.length === 1 ? ids[0] : null,
    message: `${result.message} ${result.slugs.slice(0, 10).join(", ")}${result.slugs.length > 10 ? `, and ${result.slugs.length - 10} more` : ""}.`,
  });

  return succeeded(result.message);
}

// ------------------------------------------------------------------- images

export async function uploadProductImagesAction(
  productId: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const slug = await productSlugOrNull(productId);
  if (!slug) return failed("That product no longer exists.");

  const files = formData
    .getAll("images")
    .filter((entry): entry is File => entry instanceof File && entry.size > 0);

  if (files.length === 0) return failed("Choose at least one image.");
  if (files.length > 10) return failed("Upload 10 images at a time at most.");

  const last = await prisma.productImage.findFirst({
    where: { productId },
    orderBy: { position: "desc" },
    select: { position: true },
  });

  let position = (last?.position ?? -1) + 1;
  let saved = 0;

  for (const file of files) {
    let storedPath: string;
    try {
      storedPath = await saveProductImage(file);
    } catch (error) {
      if (error instanceof UploadError) {
        return failed(
          saved > 0
            ? `Saved ${saved} image(s), then stopped: ${error.message}`
            : error.message,
        );
      }
      throw error;
    }

    await prisma.productImage.create({
      data: { productId, path: storedPath, position },
    });
    position += 1;
    saved += 1;
  }

  invalidateProduct(slug);
  return succeeded(`Uploaded ${saved} image(s).`);
}

/**
 * Used as a plain form action (no useActionState), so it takes FormData
 * directly and reports nothing: the re-rendered inputs show what was saved.
 */
export async function saveImageAltAction(
  productId: string,
  formData: FormData,
): Promise<void> {
  await requireAdmin();

  const slug = await productSlugOrNull(productId);
  if (!slug) return;

  const ids = formData.getAll("imageId").map(String);

  for (const imageId of ids) {
    const parsed = ImageAltSchema.safeParse({
      imageId,
      alt: String(formData.get(`alt-${imageId}`) ?? ""),
    });
    if (!parsed.success) continue;

    await prisma.productImage.updateMany({
      // Scoped by productId so an id from another product cannot be edited.
      where: { id: parsed.data.imageId, productId },
      data: { alt: parsed.data.alt || null },
    });
  }

  invalidateProduct(slug);
}

export async function deleteProductImageAction(
  imageId: string,
): Promise<void> {
  await requireAdmin();

  const image = await prisma.productImage.findUnique({
    where: { id: imageId },
    select: { path: true, product: { select: { id: true, slug: true } } },
  });
  if (!image) return;

  await prisma.productImage.delete({ where: { id: imageId } });
  await deleteUploadedImage(image.path);

  invalidateProduct(image.product.slug);
}

/** Swaps an image with its neighbour to reorder the gallery. */
export async function moveProductImageAction(
  imageId: string,
  direction: "up" | "down",
): Promise<void> {
  await requireAdmin();

  const image = await prisma.productImage.findUnique({
    where: { id: imageId },
    select: {
      id: true,
      position: true,
      productId: true,
      product: { select: { slug: true } },
    },
  });
  if (!image) return;

  const neighbour = await prisma.productImage.findFirst({
    where:
      direction === "up"
        ? { productId: image.productId, position: { lt: image.position } }
        : { productId: image.productId, position: { gt: image.position } },
    orderBy: { position: direction === "up" ? "desc" : "asc" },
    select: { id: true, position: true },
  });
  if (!neighbour) return;

  await prisma.$transaction([
    prisma.productImage.update({
      where: { id: image.id },
      data: { position: neighbour.position },
    }),
    prisma.productImage.update({
      where: { id: neighbour.id },
      data: { position: image.position },
    }),
  ]);

  invalidateProduct(image.product.slug);
}

// ------------------------------------------------------------------ options

export async function addProductOptionAction(
  productId: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const slug = await productSlugOrNull(productId);
  if (!slug) return failed("That product no longer exists.");

  const parsed = OptionSchema.safeParse({
    name: String(formData.get("optionName") ?? ""),
    values: String(formData.get("optionValues") ?? ""),
  });

  if (!parsed.success) {
    return failed("Check the option name and values.", fieldErrors(parsed.error));
  }

  const existingAxes = await prisma.productOption.count({ where: { productId } });
  if (existingAxes >= 3) {
    return failed("Three option axes is the maximum.");
  }

  const last = await prisma.productOption.findFirst({
    where: { productId },
    orderBy: { position: "desc" },
    select: { position: true },
  });

  try {
    await prisma.productOption.create({
      data: {
        productId,
        name: parsed.data.name,
        position: (last?.position ?? -1) + 1,
        values: {
          create: parsed.data.values.map((value, index) => ({
            value,
            position: index,
          })),
        },
      },
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      return failed(`This product already has an option called "${parsed.data.name}".`);
    }
    throw error;
  }

  const { created } = await syncVariantsForProduct(productId);
  invalidateProduct(slug);

  return succeeded(
    `Option added. ${created} variant(s) generated -- set their prices and stock below.`,
  );
}

export async function deleteProductOptionAction(
  optionId: string,
): Promise<void> {
  await requireAdmin();

  const option = await prisma.productOption.findUnique({
    where: { id: optionId },
    select: { productId: true, product: { select: { slug: true } } },
  });
  if (!option) return;

  await prisma.productOption.delete({ where: { id: optionId } });
  await syncVariantsForProduct(option.productId);

  invalidateProduct(option.product.slug);
}

// ----------------------------------------------------------------- variants

export async function saveVariantsAction(
  productId: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const slug = await productSlugOrNull(productId);
  if (!slug) return failed("That product no longer exists.");

  const ids = formData.getAll("variantId").map(String);
  if (ids.length === 0) return failed("There are no variants to save.");

  // Only variants that really belong to this product may be written.
  const owned = new Set(
    (
      await prisma.productVariant.findMany({
        where: { productId },
        select: { id: true },
      })
    ).map((variant) => variant.id),
  );

  const errors: Record<string, string> = {};
  const rows: {
    id: string;
    sku: string;
    priceMinor: number;
    compareAtMinor: number | null;
    costMinor: number | null;
    stock: number;
    lowStockAt: number;
    isActive: boolean;
  }[] = [];

  for (const id of ids) {
    if (!owned.has(id)) continue;

    const parsed = VariantRowSchema.safeParse({
      id,
      sku: String(formData.get(`sku-${id}`) ?? ""),
      price: String(formData.get(`price-${id}`) ?? ""),
      compareAt: String(formData.get(`compareAt-${id}`) ?? ""),
      cost: String(formData.get(`cost-${id}`) ?? ""),
      stock: String(formData.get(`stock-${id}`) ?? "0"),
      lowStockAt: String(formData.get(`lowStockAt-${id}`) ?? "0"),
      isActive: formData.get(`isActive-${id}`) === "on",
    });

    if (!parsed.success) {
      for (const [field, message] of Object.entries(fieldErrors(parsed.error))) {
        errors[`${field}-${id}`] = message;
      }
      continue;
    }

    rows.push({
      id,
      sku: parsed.data.sku,
      priceMinor: parsed.data.price,
      compareAtMinor: parsed.data.compareAt,
      costMinor: parsed.data.cost,
      stock: parsed.data.stock,
      lowStockAt: parsed.data.lowStockAt,
      isActive: parsed.data.isActive,
    });
  }

  if (Object.keys(errors).length > 0) {
    return failed("Some rows could not be saved.", errors);
  }

  // Catch duplicates inside the batch before the database does, so the message
  // names the offending SKU instead of surfacing a constraint error.
  const seen = new Map<string, string>();
  for (const row of rows) {
    const key = row.sku.toUpperCase();
    if (seen.has(key)) {
      return failed(`Two rows share the SKU "${row.sku}". SKUs must be unique.`, {
        [`sku-${row.id}`]: "Duplicate SKU",
      });
    }
    seen.set(key, row.id);
  }

  try {
    await prisma.$transaction(
      rows.map((row) =>
        prisma.productVariant.update({
          where: { id: row.id },
          data: {
            sku: row.sku,
            priceMinor: row.priceMinor,
            compareAtMinor: row.compareAtMinor,
            costMinor: row.costMinor,
            stock: row.stock,
            lowStockAt: row.lowStockAt,
            isActive: row.isActive,
          },
        }),
      ),
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      return failed(
        "One of those SKUs is already used by another product. Nothing was saved.",
      );
    }
    throw error;
  }

  // Prices and stock changed, so the denormalised rollup must follow.
  await syncProductRollup(prisma, productId);
  invalidateProduct(slug);

  // The prices and stock numbers themselves, not just "variants saved": this
  // is the screen a wrong price comes from, and the old value is the thing
  // nobody can reconstruct afterwards.
  await recordActivity({
    actor: admin,
    entity: "product",
    entityId: productId,
    message: `Saved ${rows.length} variant${rows.length === 1 ? "" : "s"} of "${slug}": ${rows
      .slice(0, 6)
      .map((row) => `${row.sku} ${toMajor(row.priceMinor).toFixed(2)} x${row.stock}`)
      .join(", ")}${rows.length > 6 ? ", ..." : ""}`,
  });

  return succeeded("Variants saved.");
}
