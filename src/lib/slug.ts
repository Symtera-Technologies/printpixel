import "server-only";
import { prisma } from "./prisma";

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 180);
}

/**
 * Appends -2, -3, ... until the slug is free. `excludeId` lets a record keep its
 * own slug while editing.
 */
async function uniqueSlug(
  desired: string,
  fallback: string,
  find: (slug: string) => Promise<{ id: string } | null>,
  excludeId?: string,
): Promise<string> {
  const base = slugify(desired) || fallback;
  let candidate = base;
  let suffix = 2;

  // Bounded so a pathological case cannot spin forever.
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const existing = await find(candidate);
    if (!existing || existing.id === excludeId) return candidate;
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }

  return `${base}-${Date.now()}`;
}

export function uniqueProductSlug(desired: string, excludeId?: string) {
  return uniqueSlug(
    desired,
    "product",
    (slug) => prisma.product.findUnique({ where: { slug }, select: { id: true } }),
    excludeId,
  );
}

export function uniqueCategorySlug(desired: string, excludeId?: string) {
  return uniqueSlug(
    desired,
    "category",
    (slug) => prisma.category.findUnique({ where: { slug }, select: { id: true } }),
    excludeId,
  );
}

export function uniqueBrandSlug(desired: string, excludeId?: string) {
  return uniqueSlug(
    desired,
    "brand",
    (slug) => prisma.brand.findUnique({ where: { slug }, select: { id: true } }),
    excludeId,
  );
}

export function uniquePageSlug(desired: string, excludeId?: string) {
  return uniqueSlug(
    desired,
    "page",
    (slug) => prisma.page.findUnique({ where: { slug }, select: { id: true } }),
    excludeId,
  );
}
