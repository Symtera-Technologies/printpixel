import type { Metadata } from "next";
import { Suspense } from "react";
import { enrolmentUri, readTwoFactor } from "@/lib/admin-totp";
import { requireAdmin } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { Card } from "@/components/ui/form";
import { TwoFactorPanel } from "./two-factor-panel";

export const metadata: Metadata = { title: "Your sign-in" };

/**
 * The one admin screen about the person using it rather than about the shop,
 * which is why it is not owner-only: a staff account protects its own access.
 */
export default function AdminAccountPage() {
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          Your sign-in
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          How this browser proves it is you.
        </p>
      </header>

      <Suspense
        fallback={
          <div className="h-64 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <TwoFactorCard />
      </Suspense>
    </div>
  );
}

async function TwoFactorCard() {
  const admin = await requireAdmin();
  const [status, settings] = await Promise.all([
    readTwoFactor(admin.id),
    getSettings(),
  ]);

  return (
    <Card
      title="Two-step sign-in"
      description="With this on, signing in asks for a code from your phone as well as your password. A stolen password is not enough on its own."
    >
      <TwoFactorPanel
        status={status}
        uri={
          status.pendingSecret
            ? enrolmentUri({
                secret: status.pendingSecret,
                email: admin.email,
                shopName: settings.name,
              })
            : null
        }
      />
    </Card>
  );
}
