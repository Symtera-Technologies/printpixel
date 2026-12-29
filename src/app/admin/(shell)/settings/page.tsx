import type { Metadata } from "next";
import { Suspense } from "react";
import { isOwner, requireAdmin } from "@/lib/auth";
import { getOrderLimits } from "@/lib/limits";
import { getSettings } from "@/lib/settings";
import { toMajor } from "@/lib/money";
import Image from "next/image";
import { Card } from "@/components/ui/form";
import { AdminTabs } from "@/components/admin/tabs";
import { SubmitButton } from "@/components/ui/submit-button";
import { OwnerOnly } from "@/components/ui/owner-only";
import { OrderLimitsForm, StoreSettingsForm } from "./settings-forms";
import { ImageUploadForm } from "./upload-form";
import { MailSettingsForm, TestEmailForm } from "./mail-form";
import { SeoSettingsForm } from "./seo-form";
import { getMailSettings } from "@/lib/mail";
import { getSeoSettings } from "@/lib/seo";
import {
  clearMailPasswordAction,
  removeFaviconAction,
  removeLogoAction,
  saveMailSettingsAction,
  saveOrderLimitsAction,
  saveSeoSettingsAction,
  saveStoreSettingsAction,
  sendTestEmailAction,
  uploadFaviconAction,
  uploadLogoAction,
} from "./actions";

export const metadata: Metadata = { title: "Settings" };

/** Money is stored in minor units; the form shows and accepts typed amounts. */
const major = (minor: number) => toMajor(minor).toFixed(2);

export default function SettingsPage() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <header>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
          Settings
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Everything here is a row in the settings table, so it changes without
          a deploy.
        </p>
      </header>

      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <SettingsBody />
      </Suspense>
    </div>
  );
}

async function SettingsBody() {
  const admin = await requireAdmin();
  if (!(await isOwner()))
    return <OwnerOnly what="Changing the store settings" />;

  const [settings, limits, mail, seo] = await Promise.all([
    getSettings(),
    getOrderLimits(),
    getMailSettings(),
    getSeoSettings(),
  ]);

  return (
    <>
      <AdminTabs
        tabs={[
          {
            id: "branding",
            label: "Branding",
            content: (
              <>
                <Card
                  title="Logo"
                  description="Shown in the storefront header, on receipts and on packing slips. Without one, the shop's name is set in type instead."
                >
                  <div className="flex flex-wrap items-start gap-6">
                    <div className="flex min-h-20 min-w-40 items-center justify-center rounded-lg border border-dashed border-zinc-300 bg-zinc-50 p-3 dark:border-zinc-700 dark:bg-zinc-950">
                      {settings.logoPath ? (
                        <Image
                          src={settings.logoPath}
                          alt={`${settings.name} logo`}
                          width={160}
                          height={64}
                          className="h-16 w-auto object-contain"
                          unoptimized
                        />
                      ) : (
                        <span className="text-xs text-zinc-500 dark:text-zinc-400">
                          No logo yet
                        </span>
                      )}
                    </div>

                    <div className="min-w-56 flex-1 space-y-3">
                      <ImageUploadForm
                        action={uploadLogoAction}
                        name="logo"
                        label="Store logo"
                        submitLabel={
                          settings.logoPath ? "Replace logo" : "Upload logo"
                        }
                        hint={
                          settings.logoPath
                            ? "Replaces the current logo everywhere it appears."
                            : "A wide image works best -- it is shown about 40px tall in the header, and printed on packing slips. Stored as webp at 512px."
                        }
                      />
                      {settings.logoPath ? (
                        <form action={removeLogoAction}>
                          <SubmitButton
                            variant="danger"
                            pendingLabel="Removing..."
                            confirm="Remove the logo? The storefront goes back to showing the shop's name."
                          >
                            Remove logo
                          </SubmitButton>
                        </form>
                      ) : null}
                    </div>
                  </div>
                </Card>

                <Card
                  title="Favicon"
                  description="The small icon browsers show in the tab and in bookmarks. Without one, visitors see the default."
                >
                  <div className="flex flex-wrap items-start gap-6">
                    <div className="flex min-h-20 min-w-40 items-center justify-center rounded-lg border border-dashed border-zinc-300 bg-zinc-50 p-3 dark:border-zinc-700 dark:bg-zinc-950">
                      {settings.faviconPath ? (
                        /*
                         * Drawn at 32px, the size it is actually used at. A favicon
                         * previewed large looks fine and then turns to mush in the tab,
                         * which is the one thing this preview exists to catch.
                         */
                        <Image
                          src={settings.faviconPath}
                          alt={`${settings.name} favicon`}
                          width={32}
                          height={32}
                          className="size-8 object-contain"
                          unoptimized
                        />
                      ) : (
                        <span className="text-xs text-zinc-500 dark:text-zinc-400">
                          No favicon yet
                        </span>
                      )}
                    </div>

                    <div className="min-w-56 flex-1 space-y-3">
                      <ImageUploadForm
                        action={uploadFaviconAction}
                        name="favicon"
                        label="Favicon"
                        submitLabel={
                          settings.faviconPath
                            ? "Replace favicon"
                            : "Upload favicon"
                        }
                        hint="A square image works best -- it is drawn as small as 16px, so a detailed logo will not survive. Stored as webp at 256px."
                      />
                      {settings.faviconPath ? (
                        <form action={removeFaviconAction}>
                          <SubmitButton
                            variant="danger"
                            pendingLabel="Removing..."
                            confirm="Remove the favicon? Browsers go back to showing the default icon."
                          >
                            Remove favicon
                          </SubmitButton>
                        </form>
                      ) : null}
                    </div>
                  </div>
                </Card>
              </>
            ),
          },
          {
            id: "store",
            label: "Store",
            content: (
              <Card
                title="Store"
                description="Name, money, contact details and shipping. Saving refreshes the whole storefront."
              >
                <StoreSettingsForm
                  action={saveStoreSettingsAction}
                  initial={{
                    name: settings.name,
                    tagline: settings.tagline,
                    currency: settings.currency,
                    locale: settings.locale,
                    country: settings.country,
                    supportEmail: settings.supportEmail,
                    phone: settings.phone,
                    address: settings.address,
                    whatsappNumber: settings.whatsappNumber,
                    whatsappMessage: settings.whatsappMessage,
                    shippingFlat: major(settings.shippingFlatMinor),
                    shippingFreeThreshold: major(
                      settings.shippingFreeThresholdMinor,
                    ),
                    codNote: settings.codNote,
                    copyrightNote: settings.copyrightNote,
                    pageSize: settings.pageSize,
                    logoWidth: settings.logoWidth,
                  }}
                />
              </Card>
            ),
          },
          {
            id: "limits",
            label: "Order limits",
            content: (
              <Card
                title="Order limits"
                description="How much one visitor may order. Read fresh on every cart and checkout, so a change applies to the next request -- including to a basket somebody is already holding."
              >
                <OrderLimitsForm
                  action={saveOrderLimitsAction}
                  initial={{
                    maxUnitsPerLine: limits.maxUnitsPerLine,
                    maxUnitsPerOrder: limits.maxUnitsPerOrder,
                    maxOrderTotal: major(limits.maxOrderTotalMinor),
                  }}
                />
              </Card>
            ),
          },
          {
            id: "email",
            label: "Email",
            content: (
              <Card
                title="Email"
                description="Order confirmations, shipping notices and cancellations, sent through your own mail server. Read fresh on every order, so turning sending off stops the next one."
              >
                <div className="space-y-5">
                  <MailSettingsForm
                    action={saveMailSettingsAction}
                    initial={{
                      mode: mail.mode,
                      host: mail.host,
                      port: mail.port,
                      secure: mail.secure,
                      user: mail.user,
                      fromName: mail.fromName || settings.name,
                      fromAddress: mail.fromAddress,
                      notifyAddress: mail.notifyAddress,
                      hasPassword: mail.hasPassword,
                      passwordUnreadable: mail.passwordUnreadable,
                    }}
                  />

                  <div className="flex flex-wrap items-start gap-6 border-t border-zinc-200 pt-5 dark:border-zinc-800">
                    <TestEmailForm
                      action={sendTestEmailAction}
                      to={admin.email}
                    />

                    {mail.hasPassword ? (
                      <form action={clearMailPasswordAction}>
                        <SubmitButton
                          variant="danger"
                          pendingLabel="Clearing..."
                          confirm="Forget the stored SMTP password? Sending will fail until you type it again."
                        >
                          Forget password
                        </SubmitButton>
                      </form>
                    ) : null}
                  </div>

                  {mail.passwordUnreadable ? (
                    <p className="text-xs text-red-600 dark:text-red-400">
                      The stored password cannot be decrypted. That happens when
                      SESSION_SECRET changes: the old value is unreadable by
                      design, so type the password in again.
                    </p>
                  ) : null}
                </div>
              </Card>
            ),
          },
          {
            id: "seo",
            label: "Search & AI",
            content: (
              <Card
                title="Search &amp; AI"
                description="The few facts that cannot be worked out from the catalogue. Titles, descriptions, breadcrumbs, prices, the sitemap and the storefront FAQ are all generated from products and the settings above -- these are the leftovers."
              >
                <SeoSettingsForm
                  action={saveSeoSettingsAction}
                  initial={{
                    twitterHandle: seo.twitterHandle,
                    sameAs: seo.sameAs.join("\n"),
                    googleVerification: seo.googleVerification,
                    bingVerification: seo.bingVerification,
                    allowAiCrawlers: seo.allowAiCrawlers,
                    returnDays: seo.returnDays,
                    deliveryMinDays: seo.deliveryMinDays,
                    deliveryMaxDays: seo.deliveryMaxDays,
                  }}
                />
              </Card>
            ),
          },
        ]}
      />

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        A product&apos;s own ceiling, and whether it tracks stock at all, are
        facts about that product rather than about the store, so they are edited
        on the product itself.
      </p>
    </>
  );
}
