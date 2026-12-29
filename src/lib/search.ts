import "server-only";
import { prisma } from "./prisma";

/**
 * One search box for the whole admin.
 *
 * Every list screen already has its own filter, which is the right tool once
 * you know which screen you want. This is for the other half of the job: a
 * customer rings up with a phone number, or half a product name, and the
 * answer is on one of fourteen screens. Typing it once and being shown where
 * it is beats guessing the screen first.
 *
 * Deliberately `contains` against indexed-enough columns rather than a
 * full-text index: the catalogue of a single shop is thousands of rows, not
 * millions, and MySQL full-text would mean a migration, a minimum word length
 * and a stopword list standing between an admin and a surname.
 *
 * shortcut: no relevance ranking -- each group comes back in its own natural
 * order and is capped. Worth revisiting if a shop ever has enough rows that
 * the first five of a group are rarely the right five.
 */

export type SearchHit = {
  /** What the row is called, which is what the admin typed half of. */
  title: string;
  /** The line under it: enough to tell two similar rows apart. */
  subtitle: string;
  href: string;
};

export type SearchGroup = {
  label: string;
  /** The list screen this group came from, for "see all". */
  href: string;
  hits: SearchHit[];
};

/** Anything shorter matches most of the catalogue and helps nobody. */
export const SEARCH_MIN_LENGTH = 2;
const PER_GROUP = 6;

export async function searchAdmin(
  raw: string,
  perGroup = PER_GROUP,
): Promise<SearchGroup[]> {
  const q = raw.trim();
  if (q.length < SEARCH_MIN_LENGTH) return [];

  const take = Math.min(Math.max(perGroup, 1), 25);

  const [orders, products, customers, categories, brands, pages] =
    await Promise.all([
      prisma.order.findMany({
        where: {
          OR: [
            { number: { contains: q } },
            { customerName: { contains: q } },
            { email: { contains: q } },
            { phone: { contains: q } },
            { city: { contains: q } },
          ],
        },
        orderBy: { placedAt: "desc" },
        take,
        select: {
          number: true,
          customerName: true,
          city: true,
          status: true,
          placedAt: true,
        },
      }),

      prisma.product.findMany({
        where: {
          OR: [
            { name: { contains: q } },
            { slug: { contains: q } },
            { variants: { some: { sku: { contains: q } } } },
          ],
        },
        orderBy: { updatedAt: "desc" },
        take,
        select: {
          id: true,
          name: true,
          status: true,
          totalStock: true,
          trackInventory: true,
        },
      }),

      prisma.customer.findMany({
        where: {
          OR: [
            { name: { contains: q } },
            { email: { contains: q } },
            { phone: { contains: q } },
            { city: { contains: q } },
          ],
        },
        orderBy: { createdAt: "desc" },
        take,
        select: { id: true, name: true, email: true, isActive: true },
      }),

      prisma.category.findMany({
        where: { OR: [{ name: { contains: q } }, { slug: { contains: q } }] },
        orderBy: { name: "asc" },
        take,
        select: { id: true, name: true, slug: true, isActive: true },
      }),

      prisma.brand.findMany({
        where: { OR: [{ name: { contains: q } }, { slug: { contains: q } }] },
        orderBy: { name: "asc" },
        take,
        select: { id: true, name: true, slug: true, isActive: true },
      }),

      prisma.page.findMany({
        // The body as well as the title: "where does it say 14 days?" is the
        // question these pages are actually searched for.
        where: {
          OR: [
            { title: { contains: q } },
            { slug: { contains: q } },
            { body: { contains: q } },
          ],
        },
        orderBy: { title: "asc" },
        take,
        select: { id: true, title: true, slug: true, isPublished: true },
      }),
    ]);

  const groups: SearchGroup[] = [
    {
      label: "Orders",
      href: `/admin/orders?q=${encodeURIComponent(q)}`,
      hits: orders.map((order) => ({
        title: order.number,
        subtitle: `${order.customerName} - ${order.city} - ${order.status.toLowerCase()}`,
        href: `/admin/orders/${order.number}`,
      })),
    },
    {
      label: "Products",
      href: `/admin/products?q=${encodeURIComponent(q)}`,
      hits: products.map((product) => ({
        title: product.name,
        subtitle: `${product.status.toLowerCase()} - ${
          product.trackInventory
            ? `${product.totalStock} in stock`
            : "made to order"
        }`,
        href: `/admin/products/${product.id}`,
      })),
    },
    {
      label: "Customers",
      href: `/admin/customers?q=${encodeURIComponent(q)}`,
      hits: customers.map((customer) => ({
        title: customer.name,
        subtitle: `${customer.email}${customer.isActive ? "" : " - closed"}`,
        href: `/admin/customers/${customer.id}`,
      })),
    },
    {
      label: "Categories",
      href: "/admin/categories",
      hits: categories.map((category) => ({
        title: category.name,
        subtitle: `/category/${category.slug}${category.isActive ? "" : " - hidden"}`,
        href: `/admin/categories/${category.id}`,
      })),
    },
    {
      label: "Brands",
      href: "/admin/brands",
      hits: brands.map((brand) => ({
        title: brand.name,
        subtitle: `/brand/${brand.slug}${brand.isActive ? "" : " - hidden"}`,
        href: `/admin/brands/${brand.id}`,
      })),
    },
    {
      label: "Pages",
      href: "/admin/pages",
      hits: pages.map((page) => ({
        title: page.title,
        subtitle: `/p/${page.slug}${page.isPublished ? "" : " - draft"}`,
        href: `/admin/pages/${page.id}`,
      })),
    },
  ];

  return groups.filter((group) => group.hits.length > 0);
}
