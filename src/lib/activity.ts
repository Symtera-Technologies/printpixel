import "server-only";
import { prisma } from "./prisma";
import type { CurrentAdmin } from "./auth";

/**
 * The shop-wide record of what admins changed.
 *
 * Orders already have their own per-order history in OrderEvent, which is what
 * the order screen shows and what a customer dispute is answered from. This is
 * the other question -- "what has been happening in here?" -- which no per-row
 * timeline can answer, and the one an owner asks after a price looks wrong or
 * an admin leaves.
 *
 * Writing is deliberately fire-and-forget: see {@link recordActivity}.
 */

/**
 * The kinds of thing that get logged, and what each one's `entityId` means.
 * The filter on /admin/activity is built from this, so a new screen that logs
 * shows up in the filter by adding a line here.
 */
export const ACTIVITY_ENTITIES = [
  { value: "product", label: "Products" },
  { value: "order", label: "Orders" },
  { value: "quote", label: "Quotes" },
  { value: "customer", label: "Customers" },
  { value: "review", label: "Reviews" },
  { value: "category", label: "Categories" },
  { value: "brand", label: "Brands" },
  { value: "page", label: "Pages" },
  { value: "storefront", label: "Storefront" },
  { value: "setting", label: "Settings" },
  { value: "admin", label: "Admins" },
  { value: "import", label: "Imports" },
] as const;

export type ActivityEntity = (typeof ACTIVITY_ENTITIES)[number]["value"];

/**
 * Where an entity's row lives in the admin, for the log to link to it.
 *
 * A Map rather than an object, because the lookup key is whatever the column
 * holds: a row written by a version that logged something this one no longer
 * knows about has to render as plain text, not as a link to nowhere.
 */
const LINKS = new Map<string, (id: string) => string>([
  ["product", (id) => `/admin/products/${id}`],
  ["order", (id) => `/admin/orders/${id}`],
  ["quote", () => "/admin/quotes"],
  ["customer", (id) => `/admin/customers/${id}`],
  ["review", () => "/admin/reviews"],
  ["category", (id) => `/admin/categories/${id}`],
  ["brand", (id) => `/admin/brands/${id}`],
  ["page", (id) => `/admin/pages/${id}`],
  ["storefront", () => "/admin/home"],
  ["setting", () => "/admin/settings"],
  ["admin", (id) => `/admin/users/${id}`],
  ["import", (id) => `/admin/import/${id}`],
]);

export function activityLink(
  entity: string,
  entityId: string | null,
): string | null {
  const build = LINKS.get(entity);
  return build && entityId ? build(entityId) : null;
}

/**
 * Writes one line, and never throws.
 *
 * This is called after the change it describes has already happened. If the
 * log table is missing, full, or the insert deadlocks, the right outcome is a
 * shipped order with no log line -- not an admin staring at an error for work
 * the shop has already done. The failure is logged to the server console,
 * which is where a missing migration will be noticed.
 *
 * It is also not awaited by its callers for correctness, only for ordering:
 * one extra insert on an action that already wrote several rows.
 */
export async function recordActivity(entry: {
  actor: CurrentAdmin;
  entity: ActivityEntity;
  entityId?: string | null;
  message: string;
}): Promise<void> {
  try {
    await prisma.activityLog.create({
      data: {
        actorId: entry.actor.id,
        actorName: entry.actor.name,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        // The column is TEXT, but a message is a sentence; a runaway one
        // would make the list unreadable rather than fail.
        message: entry.message.slice(0, 500),
      },
    });
  } catch (error) {
    console.error("[activity] could not record an entry", error);
  }
}

/**
 * The same, for the actions that return an ActionState: logs only when the
 * change actually happened, with the sentence the admin was shown.
 *
 * Saves every call site an `if (result.ok)` and keeps the log and the message
 * on screen from drifting apart.
 */
export async function recordIfDone<T extends { ok?: boolean; message?: string }>(
  result: T,
  entry: {
    actor: CurrentAdmin;
    entity: ActivityEntity;
    entityId?: string | null;
    message?: string;
  },
): Promise<T> {
  if (result.ok && (entry.message || result.message)) {
    await recordActivity({
      actor: entry.actor,
      entity: entry.entity,
      entityId: entry.entityId,
      message: entry.message ?? result.message ?? "",
    });
  }
  return result;
}

export type ActivityRow = {
  id: string;
  actorId: string | null;
  actorName: string;
  entity: string;
  entityId: string | null;
  message: string;
  createdAt: Date;
};

export type ActivityPage = {
  rows: ActivityRow[];
  total: number;
  page: number;
  pageCount: number;
};

export const ACTIVITY_PAGE_SIZE = 50;

export async function listActivity(query: {
  /** A name, not an id: see {@link activityActors}. */
  actor?: string;
  entity?: string;
  /** Matches the message text, which is where the detail is. */
  q?: string;
  page?: number;
  pageSize?: number;
}): Promise<ActivityPage> {
  const pageSize = Math.min(
    Math.max(query.pageSize ?? ACTIVITY_PAGE_SIZE, 1),
    200,
  );

  const where = {
    ...(query.actor ? { actorName: query.actor } : {}),
    ...(query.entity ? { entity: query.entity } : {}),
    ...(query.q ? { message: { contains: query.q } } : {}),
  };

  const total = await prisma.activityLog.count({ where });
  const pageCount = Math.max(Math.ceil(total / pageSize), 1);
  const page = Math.min(Math.max(query.page ?? 1, 1), pageCount);

  const rows = await prisma.activityLog.findMany({
    where,
    orderBy: { createdAt: "desc" },
    skip: (page - 1) * pageSize,
    take: pageSize,
  });

  return { rows, total, page, pageCount };
}

/** The last few things one admin did, for their own page. */
export function recentActivityBy(
  actorId: string,
  take = 10,
): Promise<ActivityRow[]> {
  return prisma.activityLog.findMany({
    where: { actorId },
    orderBy: { createdAt: "desc" },
    take,
  });
}

/**
 * Who appears in the log at all, for the filter's dropdown.
 *
 * By name rather than by id, which is also how the filter queries. An admin
 * account deleted and made again is two ids and one colleague, and a list
 * offering the same name four times with no way to tell them apart is worse
 * than a list that over-matches by one person in the rare case of two
 * colleagues who share a name.
 */
export async function activityActors(): Promise<string[]> {
  const rows = await prisma.activityLog.findMany({
    distinct: ["actorName"],
    orderBy: { actorName: "asc" },
    select: { actorName: true },
  });

  return rows.map((row) => row.actorName);
}
