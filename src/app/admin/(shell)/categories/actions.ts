"use server";

import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin, requireOwner } from "@/lib/auth";
import { recordActivity } from "@/lib/activity";
import { prisma } from "@/lib/prisma";
import { TAGS } from "@/lib/cache-tags";
import { uniqueCategorySlug } from "@/lib/slug";
import { CategorySchema, fieldErrors } from "@/lib/validation";
import { failed, succeeded, type ActionState } from "@/lib/action-state";
import { UploadError, deleteUploadedImage, saveUpload } from "@/lib/uploads";

function readForm(formData: FormData) {
  return {
    name: String(formData.get("name") ?? ""),
    slug: String(formData.get("slug") ?? ""),
    description: String(formData.get("description") ?? ""),
    isActive: formData.get("isActive") === "on",
    position: String(formData.get("position") ?? "0"),
  };
}

export async function createCategoryAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  // Server Actions are reachable by direct POST, so authorise here rather than
  // trusting that only the admin UI can reach this code.
  const admin = await requireAdmin();

  const parsed = CategorySchema.safeParse(readForm(formData));
  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  const { name, slug, description, isActive, position } = parsed.data;

  const created = await prisma.category.create({
    data: {
      name,
      slug: await uniqueCategorySlug(slug || name),
      description: description || null,
      isActive,
      position,
    },
    select: { id: true, slug: true },
  });

  updateTag(TAGS.categories);
  updateTag(TAGS.category(created.slug));
  await recordActivity({
    actor: admin,
    entity: "category",
    entityId: created.id,
    message: `Created the category "${name}"${isActive ? "" : ", hidden"}.`,
  });

  redirect("/admin/categories");
}

export async function updateCategoryAction(
  id: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const existing = await prisma.category.findUnique({
    where: { id },
    select: { slug: true },
  });
  if (!existing) return failed("That category no longer exists.");

  const parsed = CategorySchema.safeParse(readForm(formData));
  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  const { name, slug, description, isActive, position } = parsed.data;

  const updated = await prisma.category.update({
    where: { id },
    data: {
      name,
      slug: await uniqueCategorySlug(slug || name, id),
      description: description || null,
      isActive,
      position,
    },
    select: { slug: true },
  });

  updateTag(TAGS.categories);
  updateTag(TAGS.category(existing.slug));
  if (updated.slug !== existing.slug) updateTag(TAGS.category(updated.slug));
  // Listing pages show category names alongside products.
  updateTag(TAGS.products);
  await recordActivity({
    actor: admin,
    entity: "category",
    entityId: id,
    message: `Edited the category "${name}"${isActive ? "" : ", now hidden"}.`,
  });

  redirect("/admin/categories");
}

export async function deleteCategoryAction(id: string): Promise<void> {
  // Owner-only: this cannot be undone from inside the admin.
  const admin = await requireOwner();

  const existing = await prisma.category.findUnique({
    where: { id },
    select: { slug: true, name: true, imagePath: true },
  });
  if (!existing) redirect("/admin/categories");

  // ProductCategory is ON DELETE CASCADE, so deleting a category drops its
  // memberships and every product survives -- losing one category, or
  // becoming uncategorised if this was its only one.
  //
  // A product whose MAIN category this was keeps the rest at their original
  // positions, so position 0 is simply absent. That is deliberate: every
  // reader takes the lowest-positioned membership rather than position 0
  // exactly, so the next category down becomes the main one and the
  // breadcrumb stays populated instead of going blank.
  await prisma.category.delete({ where: { id } });

  updateTag(TAGS.categories);
  updateTag(TAGS.category(existing.slug));
  updateTag(TAGS.products);

  // Nothing can reach the icon once the row is gone, so leaving it on disk
  // would accumulate orphans that no screen can ever show or clear.
  if (existing.imagePath) await deleteUploadedImage(existing.imagePath);

  await recordActivity({
    actor: admin,
    entity: "category",
    message: `Deleted the category "${existing.name}". Its products kept their other categories.`,
  });

  redirect("/admin/categories");
}

/**
 * The round icon shown in the home-page category row. Separate from the
 * category form so editing a name does not require re-picking the icon.
 */
export async function uploadCategoryIconAction(
  id: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const existing = await prisma.category.findUnique({
    where: { id },
    select: { slug: true, imagePath: true },
  });
  if (!existing) return failed("That category no longer exists.");

  const file = formData.get("icon");
  if (!(file instanceof File) || file.size === 0) {
    return failed("Choose an image to upload.");
  }

  let path: string;
  try {
    path = await saveUpload(file, "categories");
  } catch (error) {
    if (error instanceof UploadError) return failed(error.message);
    throw error;
  }

  await prisma.category.update({ where: { id }, data: { imagePath: path } });

  updateTag(TAGS.categories);
  updateTag(TAGS.category(existing.slug));
  updateTag(TAGS.home);

  // The previous icon is unreachable now, so leaving it on disk would leak.
  if (existing.imagePath && existing.imagePath !== path) {
    await deleteUploadedImage(existing.imagePath);
  }

  return succeeded("Icon updated.");
}
