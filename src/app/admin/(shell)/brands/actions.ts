"use server";

import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin, requireOwner } from "@/lib/auth";
import { recordActivity } from "@/lib/activity";
import { prisma } from "@/lib/prisma";
import { TAGS } from "@/lib/cache-tags";
import { uniqueBrandSlug } from "@/lib/slug";
import { BrandSchema, fieldErrors } from "@/lib/validation";
import { failed, succeeded, type ActionState } from "@/lib/action-state";
import { UploadError, deleteUploadedImage, saveUpload } from "@/lib/uploads";

/**
 * Brands, from the admin side.
 *
 * Every action authorises itself: a Server Action is reachable by direct POST
 * whatever the screen renders. Deleting is owner-only, like deleting a
 * category -- it is one of the things that cannot be undone from in here.
 *
 * Products carry the brand's name on their cards and in their markup, so a
 * rename invalidates the catalogue as well as the brand pages. Getting that
 * wrong would leave the old name on every card until the cacheLife lapsed.
 */
function readForm(formData: FormData) {
  return {
    name: String(formData.get("name") ?? ""),
    slug: String(formData.get("slug") ?? ""),
    description: String(formData.get("description") ?? ""),
    website: String(formData.get("website") ?? ""),
    isActive: formData.get("isActive") === "on",
    position: String(formData.get("position") ?? "0"),
  };
}

export async function createBrandAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const parsed = BrandSchema.safeParse(readForm(formData));
  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  const { name, slug, description, website, isActive, position } = parsed.data;

  const created = await prisma.brand.create({
    data: {
      name,
      slug: await uniqueBrandSlug(slug || name),
      description: description || null,
      website: website || null,
      isActive,
      position,
    },
    select: { id: true, slug: true },
  });

  updateTag(TAGS.brands);
  updateTag(TAGS.brand(created.slug));
  await recordActivity({
    actor: admin,
    entity: "brand",
    entityId: created.id,
    message: `Created the brand "${name}"${isActive ? "" : ", hidden"}.`,
  });

  redirect("/admin/brands");
}

export async function updateBrandAction(
  id: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const existing = await prisma.brand.findUnique({
    where: { id },
    select: { slug: true },
  });
  if (!existing) return failed("That brand no longer exists.");

  const parsed = BrandSchema.safeParse(readForm(formData));
  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  const { name, slug, description, website, isActive, position } = parsed.data;

  const updated = await prisma.brand.update({
    where: { id },
    data: {
      name,
      slug: await uniqueBrandSlug(slug || name, id),
      description: description || null,
      website: website || null,
      isActive,
      position,
    },
    select: { slug: true },
  });

  updateTag(TAGS.brands);
  updateTag(TAGS.brand(existing.slug));
  if (updated.slug !== existing.slug) updateTag(TAGS.brand(updated.slug));
  // Cards and product pages print the brand's name, so they are stale too.
  updateTag(TAGS.products);
  await recordActivity({
    actor: admin,
    entity: "brand",
    entityId: id,
    message: `Edited the brand "${name}"${isActive ? "" : ", now hidden"}.`,
  });

  redirect("/admin/brands");
}

export async function deleteBrandAction(id: string): Promise<void> {
  // Owner-only: this cannot be undone from inside the admin.
  const admin = await requireOwner();

  const existing = await prisma.brand.findUnique({
    where: { id },
    select: { slug: true, name: true, logoPath: true },
  });
  if (!existing) redirect("/admin/brands");

  // Product.brandId is ON DELETE SET NULL, so the products survive unbranded.
  // Losing a brand must never take a catalogue with it.
  await prisma.brand.delete({ where: { id } });

  updateTag(TAGS.brands);
  updateTag(TAGS.brand(existing.slug));
  updateTag(TAGS.products);

  // Nothing can reach the logo once the row is gone, so leaving it on disk
  // would accumulate orphans no screen can ever show or clear.
  if (existing.logoPath) await deleteUploadedImage(existing.logoPath);

  await recordActivity({
    actor: admin,
    entity: "brand",
    message: `Deleted the brand "${existing.name}". Its products are unbranded now.`,
  });

  redirect("/admin/brands");
}

export async function uploadBrandLogoAction(
  id: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const existing = await prisma.brand.findUnique({
    where: { id },
    select: { slug: true, logoPath: true },
  });
  if (!existing) return failed("That brand no longer exists.");

  const file = formData.get("logo");
  if (!(file instanceof File) || file.size === 0) {
    return failed("Choose an image to upload.");
  }

  let path: string;
  try {
    path = await saveUpload(file, "brands");
  } catch (error) {
    if (error instanceof UploadError) return failed(error.message);
    throw error;
  }

  await prisma.brand.update({ where: { id }, data: { logoPath: path } });

  updateTag(TAGS.brands);
  updateTag(TAGS.brand(existing.slug));

  // The previous logo is unreachable now, so leaving it on disk would leak.
  if (existing.logoPath && existing.logoPath !== path) {
    await deleteUploadedImage(existing.logoPath);
  }

  return succeeded("Logo updated.");
}
