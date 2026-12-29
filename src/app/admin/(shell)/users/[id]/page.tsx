import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { getAdmin } from "@/lib/admins";
import { activityLink, recentActivityBy } from "@/lib/activity";
import { getSettings } from "@/lib/settings";
import { Badge, Card } from "@/components/ui/form";
import { OwnerOnly } from "@/components/ui/owner-only";
import {
  ActiveForm,
  AdminDetailsForm,
  PasswordForm,
  RoleForm,
  TwoFactorOffForm,
} from "../user-forms";
import {
  clearAdminTwoFactorAction,
  resetAdminPasswordAction,
  setAdminActiveAction,
  setAdminRoleAction,
  updateAdminAction,
} from "../actions";

export const metadata: Metadata = { title: "Edit admin" };

export default function EditAdminPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <Link
        href="/admin/users"
        className="text-sm text-zinc-500 hover:underline dark:text-zinc-400"
      >
        Back to admins
      </Link>

      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <AdminEditor params={params} />
      </Suspense>
    </div>
  );
}

async function AdminEditor({ params }: { params: Promise<{ id: string }> }) {
  const acting = await requireAdmin();
  if (acting.role !== "OWNER") {
    return <OwnerOnly what="Managing admin accounts" />;
  }

  const { id } = await params;
  const admin = await getAdmin(id);
  if (!admin) notFound();

  // The same comparison the guards in lib/admins.ts make, so the screen does
  // not offer a button the action is going to refuse.
  const isSelf = acting.id === admin.id;

  return (
    <>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          {admin.name}
        </h1>
        {admin.role === "OWNER" ? (
          <Badge tone="blue">Owner</Badge>
        ) : (
          <Badge>Staff</Badge>
        )}
        {admin.isActive ? (
          <Badge tone="green">Active</Badge>
        ) : (
          <Badge tone="red">Deactivated</Badge>
        )}
        {admin.twoFactorOn ? <Badge tone="green">Two-step</Badge> : null}
        {isSelf ? <Badge tone="amber">You</Badge> : null}
      </header>

      <Card title="Details">
        <AdminDetailsForm
          action={updateAdminAction.bind(null, admin.id)}
          initial={{ name: admin.name, email: admin.email }}
        />
      </Card>

      <Card
        title="Role"
        description="Staff run the shop day to day. Owners also change the settings, delete catalogue entries and manage these accounts."
      >
        <RoleForm
          action={setAdminRoleAction.bind(null, admin.id)}
          role={admin.role}
          isSelf={isSelf}
        />
      </Card>

      <Card
        title="Password"
        description={
          admin.passwordChangedAt
            ? `Last set on ${admin.passwordChangedAt.slice(0, 10)}. Setting a new one ends every session they have open.`
            : "Still on the password it was created with. Setting a new one ends every session they have open."
        }
      >
        <PasswordForm action={resetAdminPasswordAction.bind(null, admin.id)} />
      </Card>

      <Card
        title="Two-step sign-in"
        description={
          isSelf
            ? "Yours is managed on Your sign-in, which asks for a code before it will turn off."
            : admin.twoFactorOn
              ? "They are asked for a code from their phone as well as a password. Turn it off only if they have lost the phone and used up their recovery codes -- they can set it up again afterwards."
              : "They sign in with a password alone. Nobody can turn this on for them: the code comes from their own phone, so they do it from Your sign-in."
        }
      >
        {isSelf ? (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            <Link href="/admin/account" className="underline">
              Go to Your sign-in
            </Link>
            .
          </p>
        ) : admin.twoFactorOn ? (
          <TwoFactorOffForm
            action={clearAdminTwoFactorAction}
            id={admin.id}
            name={admin.name}
          />
        ) : (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Nothing to turn off.
          </p>
        )}
      </Card>

      <Card
        title="Recent activity"
        description="The last ten changes this admin made. The whole log, for everybody, is under Activity."
      >
        <RecentActivity adminId={admin.id} />
      </Card>

      <Card
        title={admin.isActive ? "Deactivate" : "Reactivate"}
        description="Accounts are deactivated, never deleted: this name is quoted in the order history, and that has to keep meaning something."
      >
        <ActiveForm
          action={setAdminActiveAction.bind(null, admin.id)}
          isActive={admin.isActive}
          isSelf={isSelf}
          name={admin.name}
        />
      </Card>
    </>
  );
}

/**
 * Not in its own Suspense boundary: this page is already inside one, and the
 * log is the same shape of query as everything else on it.
 */
async function RecentActivity({ adminId }: { adminId: string }) {
  const [settings, rows] = await Promise.all([
    getSettings(),
    recentActivityBy(adminId),
  ]);

  if (rows.length === 0) {
    return (
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        Nothing logged for this account yet.
      </p>
    );
  }

  return (
    <ul className="flex flex-col gap-2.5 text-sm">
      {rows.map((row) => {
        const href = activityLink(row.entity, row.entityId);
        return (
          <li key={row.id} className="flex flex-wrap gap-x-2 gap-y-0.5">
            <span className="shrink-0 text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
              {row.createdAt.toLocaleString(settings.locale, {
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
            <span className="text-zinc-600 dark:text-zinc-400">
              {row.message}
            </span>
            {href ? (
              <Link
                href={href}
                className="text-xs text-zinc-500 hover:underline dark:text-zinc-400"
              >
                Open
              </Link>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
