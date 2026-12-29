import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { isOwner, requireAdmin } from "@/lib/auth";
import { listAdmins } from "@/lib/admins";
import { Badge, Card, EmptyState } from "@/components/ui/form";
import { OwnerOnly } from "@/components/ui/owner-only";
import { NewAdminForm } from "./user-forms";
import { createAdminAction } from "./actions";

export const metadata: Metadata = { title: "Admins" };

export default function AdminUsersPage() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          Admins
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Who can sign in, and what they are allowed to change.
        </p>
      </header>

      <Suspense
        fallback={
          <div className="h-64 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <AdminsBody />
      </Suspense>
    </div>
  );
}

async function AdminsBody() {
  await requireAdmin();
  if (!(await isOwner())) return <OwnerOnly what="Managing admin accounts" />;

  const admins = await listAdmins();

  return (
    <>
      {admins.length === 0 ? (
        <Card>
          <EmptyState>No admins. That should not be possible.</EmptyState>
        </Card>
      ) : (
        <Card className="overflow-hidden p-0">
          <table className="w-full text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-left dark:border-zinc-800 dark:bg-zinc-950">
              <tr>
                <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
                  Name
                </th>
                <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
                  Role
                </th>
                <th className="px-4 py-2.5 font-medium text-zinc-600 dark:text-zinc-400">
                  Access
                </th>
                <th className="px-4 py-2.5 text-right font-medium text-zinc-600 dark:text-zinc-400">
                  Last signed in
                </th>
              </tr>
            </thead>
            <tbody>
              {admins.map((admin) => (
                <tr
                  key={admin.id}
                  className="border-b border-zinc-100 last:border-0 dark:border-zinc-800"
                >
                  <td className="px-4 py-3">
                    <Link
                      href={`/admin/users/${admin.id}`}
                      className="font-medium text-zinc-900 hover:underline dark:text-zinc-100"
                    >
                      {admin.name}
                    </Link>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {admin.email}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    {admin.role === "OWNER" ? (
                      <Badge tone="blue">Owner</Badge>
                    ) : (
                      <Badge>Staff</Badge>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className="flex flex-wrap gap-1">
                      {admin.isActive ? (
                        <Badge tone="green">Active</Badge>
                      ) : (
                        <Badge tone="red">Deactivated</Badge>
                      )}
                      {admin.twoFactorOn ? (
                        <Badge tone="blue">Two-step</Badge>
                      ) : null}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right text-xs text-zinc-500 dark:text-zinc-400">
                    {admin.lastLoginAt
                      ? admin.lastLoginAt.slice(0, 10)
                      : "never"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Card
        title="Add an admin"
        description="They can sign in straight away with the password you set here."
      >
        <NewAdminForm action={createAdminAction} />
      </Card>

      <Card title="What the two roles mean">
        <ul className="list-disc space-y-1 pl-5 text-sm text-zinc-600 dark:text-zinc-400">
          <li>
            <strong className="font-medium text-zinc-900 dark:text-zinc-100">
              Staff
            </strong>{" "}
            run the shop: products, stock, images, the home page, reviews,
            written pages and the whole order queue.
          </li>
          <li>
            <strong className="font-medium text-zinc-900 dark:text-zinc-100">
              Owner
            </strong>{" "}
            additionally changes the settings, deletes products, categories and
            pages, and manages these accounts.
          </li>
        </ul>
      </Card>
    </>
  );
}
