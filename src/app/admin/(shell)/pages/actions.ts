"use server";

import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin, requireOwner } from "@/lib/auth";
import { recordActivity } from "@/lib/activity";
import { prisma } from "@/lib/prisma";
import { TAGS } from "@/lib/cache-tags";
import { uniquePageSlug } from "@/lib/slug";
import { PageSchema, fieldErrors } from "@/lib/validation";
import { failed, type ActionState } from "@/lib/action-state";

/**
 * The CMS pages behind /p/[slug] -- about, shipping, privacy, terms, contact.
 *
 * Each action authorises itself: a Server Action is reachable by direct POST
 * whatever the UI renders.
 *
 * Invalidation always covers both `pages` (the footer link list, and
 * generateStaticParams' slug list) and `page:<slug>` (the page itself). On a
 * rename, both the old and the new slug are invalidated, or the old URL would
 * keep serving the page from the cache after it stopped existing.
 */

function readForm(formData: FormData) {
  return {
    title: String(formData.get("title") ?? ""),
    slug: String(formData.get("slug") ?? ""),
    body: String(formData.get("body") ?? ""),
    seoTitle: String(formData.get("seoTitle") ?? ""),
    seoDesc: String(formData.get("seoDesc") ?? ""),
    isPublished: formData.get("isPublished") === "on",
  };
}

export async function createPageAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const parsed = PageSchema.safeParse(readForm(formData));
  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  const { title, slug, body, seoTitle, seoDesc, isPublished } = parsed.data;

  const created = await prisma.page.create({
    data: {
      title,
      slug: await uniquePageSlug(slug || title),
      body,
      seoTitle: seoTitle || null,
      seoDesc: seoDesc || null,
      isPublished,
    },
    select: { id: true, slug: true },
  });

  updateTag(TAGS.pages);
  updateTag(TAGS.page(created.slug));
  await recordActivity({
    actor: admin,
    entity: "page",
    entityId: created.id,
    message: `Created the page "${title}"${isPublished ? "" : " as a draft"}.`,
  });

  redirect("/admin/pages");
}

export async function updatePageAction(
  id: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin();

  const existing = await prisma.page.findUnique({
    where: { id },
    select: { slug: true },
  });
  if (!existing) return failed("That page no longer exists.");

  const parsed = PageSchema.safeParse(readForm(formData));
  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  const { title, slug, body, seoTitle, seoDesc, isPublished } = parsed.data;

  const updated = await prisma.page.update({
    where: { id },
    data: {
      title,
      slug: await uniquePageSlug(slug || title, id),
      body,
      seoTitle: seoTitle || null,
      seoDesc: seoDesc || null,
      isPublished,
    },
    select: { slug: true },
  });

  updateTag(TAGS.pages);
  updateTag(TAGS.page(existing.slug));
  if (updated.slug !== existing.slug) updateTag(TAGS.page(updated.slug));
  await recordActivity({
    actor: admin,
    entity: "page",
    entityId: id,
    message: `Edited the page "${title}"${isPublished ? "" : ", now a draft"}.`,
  });

  redirect("/admin/pages");
}

export async function deletePageAction(id: string): Promise<void> {
  // Owner-only: this cannot be undone from inside the admin.
  const admin = await requireOwner();

  const existing = await prisma.page.findUnique({
    where: { id },
    select: { slug: true, title: true },
  });
  if (!existing) redirect("/admin/pages");

  await prisma.page.delete({ where: { id } });

  updateTag(TAGS.pages);
  updateTag(TAGS.page(existing.slug));
  await recordActivity({
    actor: admin,
    entity: "page",
    message: `Deleted the page "${existing.title}".`,
  });

  redirect("/admin/pages");
}
