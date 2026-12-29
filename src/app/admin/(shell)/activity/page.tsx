import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { isOwner, requireAdmin } from "@/lib/auth";
import {
  ACTIVITY_ENTITIES,
  activityActors,
  activityLink,
  listActivity,
} from "@/lib/activity";
import { getSettings } from "@/lib/settings";
import {
  Badge,
  Card,
  EmptyState,
  inputClass,
  secondaryButtonClass,
} from "@/components/ui/form";
import { OwnerOnly } from "@/components/ui/owner-only";

export const metadata: Metadata = { title: "Activity" };

type SearchParams = Promise<{
  actor?: string;
  entity?: string;
  q?: string;
  page?: string;
}>;

/**
 * Who changed what, newest first.
 *
 * Owner-only, like Admins and Settings: it is a record of other people's work,
 * and a staff account reading which colleague unpublished a product is the
 * sort of thing a shop owner should get to decide to share. It explains
 * itself rather than redirecting -- staff arriving from the nav have done
 * nothing wrong.
 *
 * Read-only on purpose. There is no button here to delete a line, and none is
 * coming: an audit trail that the people it audits can edit is decoration.
 */
export default function ActivityPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          Activity
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Every change an admin made, newest first. Nothing here can be edited
          or deleted.
        </p>
      </header>

      <Suspense
        fallback={
          <div className="h-20 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();
  if (!(await isOwner())) return <OwnerOnly what="The activity log" />;

  const { actor = "", entity = "", q = "", page: pageParam } = await searchParams;
  const query = q.trim();

  const [settings, actors, page] = await Promise.all([
    getSettings(),
    activityActors(),
    listActivity({
      actor: actor || undefined,
      entity: entity || undefined,
      q: query || undefined,
      page: Math.max(1, Number(pageParam ?? "1") || 1),
    }),
  ]);

  const pageLink = (target: number) => {
    const next = new URLSearchParams();
    if (actor) next.set("actor", actor);
    if (entity) next.set("entity", entity);
    if (query) next.set("q", query);
    if (target > 1) next.set("page", String(target));
    const suffix = next.toString();
    return suffix ? `/admin/activity?${suffix}` : "/admin/activity";
  };

  return (
    <div className="flex flex-col gap-6">
      {/* A plain GET form like every other filter in here, so a filtered view
          is a URL that can be bookmarked or sent to somebody. */}
      <Card className="p-4">
        <form method="get" className="flex flex-wrap items-end gap-3">
          <div className="min-w-48 flex-1">
            <label
              htmlFor="q"
              className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400"
            >
              Search what was written
            </label>
            <input
              id="q"
              name="q"
              defaultValue={query}
              placeholder="e.g. a product name or a price"
              className={inputClass}
            />
          </div>

          <div>
            <label
              htmlFor="actor"
              className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400"
            >
              Who
            </label>
            <select
              id="actor"
              name="actor"
              defaultValue={actor}
              className={inputClass}
            >
              <option value="">Anyone</option>
              {actors.map((person) => (
                <option key={person} value={person}>
                  {person}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="entity"
              className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-400"
            >
              What
            </label>
            <select
              id="entity"
              name="entity"
              defaultValue={entity}
              className={inputClass}
            >
              <option value="">Everything</option>
              {ACTIVITY_ENTITIES.map((kind) => (
                <option key={kind.value} value={kind.value}>
                  {kind.label}
                </option>
              ))}
            </select>
          </div>

          <button type="submit" className={secondaryButtonClass}>
            Apply
          </button>
          <Link
            href="/admin/activity"
            className="px-1 py-2 text-sm text-zinc-500 hover:underline dark:text-zinc-400"
          >
            Reset
          </Link>
        </form>
      </Card>

      {page.total === 0 ? (
        <Card>
          <EmptyState>
            {actor || entity || query
              ? "Nothing in the log matches those filters."
              : "Nothing logged yet. The next change an admin makes will appear here."}
          </EmptyState>
        </Card>
      ) : (
        <Card className="scroll-slim overflow-x-auto p-0">
          <table className="w-full min-w-2xl text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-left dark:border-zinc-800 dark:bg-zinc-950">
              <tr>
                <Th>When</Th>
                <Th>Who</Th>
                <Th>What</Th>
                <Th>Change</Th>
              </tr>
            </thead>
            <tbody>
              {page.rows.map((row) => {
                const href = activityLink(row.entity, row.entityId);
                const kind = ACTIVITY_ENTITIES.find(
                  (entry) => entry.value === row.entity,
                );

                return (
                  <tr
                    key={row.id}
                    className="border-b border-zinc-100 last:border-0 dark:border-zinc-800"
                  >
                    <td className="px-4 py-3 align-top whitespace-nowrap text-xs text-zinc-500 dark:text-zinc-400">
                      {row.createdAt.toLocaleString(settings.locale, {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="px-4 py-3 align-top whitespace-nowrap text-zinc-900 dark:text-zinc-100">
                      {row.actorName}
                    </td>
                    <td className="px-4 py-3 align-top">
                      <Badge>{kind?.label ?? row.entity}</Badge>
                    </td>
                    <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
                      {row.message}
                      {href ? (
                        <>
                          {" "}
                          <Link
                            href={href}
                            className="whitespace-nowrap text-xs text-zinc-500 hover:underline dark:text-zinc-400"
                          >
                            Open
                          </Link>
                        </>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}

      {page.total > 0 ? (
        <div className="flex items-center justify-between text-sm text-zinc-500 dark:text-zinc-400">
          <span>
            {page.total} change{page.total === 1 ? "" : "s"} - page {page.page}{" "}
            of {page.pageCount}
          </span>
          <div className="flex gap-2">
            {page.page > 1 ? (
              <Link
                href={pageLink(page.page - 1)}
                className={secondaryButtonClass}
              >
                Previous
              </Link>
            ) : null}
            {page.page < page.pageCount ? (
              <Link
                href={pageLink(page.page + 1)}
                className={secondaryButtonClass}
              >
                Next
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Th({ children }: { children: string }) {
  return (
    <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
      {children}
    </th>
  );
}
