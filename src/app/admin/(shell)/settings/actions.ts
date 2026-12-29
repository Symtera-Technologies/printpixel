"use server";

import { updateTag } from "next/cache";
import { requireOwner } from "@/lib/auth";
import { recordActivity } from "@/lib/activity";
import { TAGS } from "@/lib/cache-tags";
import { LIMIT_KEYS } from "@/lib/limits";
import { clearMailPassword, writeMailSettings } from "@/lib/mail";
import { toMajor } from "@/lib/money";
import { sendTestMail } from "@/lib/order-mail";
import { SEO_KEYS } from "@/lib/seo";
import { getSettings, SETTING_KEYS, writeSettings } from "@/lib/settings";
import { deleteUploadedImage, saveUpload, UploadError } from "@/lib/uploads";
import {
  MailSettingsSchema,
  OrderLimitsSchema,
  SeoSettingsSchema,
  StoreSettingsSchema,
  fieldErrors,
} from "@/lib/validation";
import { failed, succeeded, type ActionState } from "@/lib/action-state";

/**
 * The key/value Setting table, edited by hand instead of by deploy.
 *
 * Two actions rather than one form, because the two halves have different
 * blast radii: the store settings are presentation (a bad currency code breaks
 * every page's money formatting), while the limits are a safety control read
 * uncached on every cart. Saving one should never be able to fail because the
 * other was wrong.
 */

export async function saveStoreSettingsAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  // Owner-only: a currency code reaches every price on the site.
  const admin = await requireOwner();

  const parsed = StoreSettingsSchema.safeParse({
    name: String(formData.get("name") ?? ""),
    tagline: String(formData.get("tagline") ?? ""),
    currency: String(formData.get("currency") ?? ""),
    locale: String(formData.get("locale") ?? ""),
    country: String(formData.get("country") ?? ""),
    supportEmail: String(formData.get("supportEmail") ?? ""),
    phone: String(formData.get("phone") ?? ""),
    address: String(formData.get("address") ?? ""),
    whatsappNumber: String(formData.get("whatsappNumber") ?? ""),
    whatsappMessage: String(formData.get("whatsappMessage") ?? ""),
    shippingFlatMinor: String(formData.get("shippingFlatMinor") ?? ""),
    shippingFreeThresholdMinor: String(
      formData.get("shippingFreeThresholdMinor") ?? "",
    ),
    codNote: String(formData.get("codNote") ?? ""),
    copyrightNote: String(formData.get("copyrightNote") ?? ""),
    logoWidth: String(formData.get("logoWidth") ?? ""),
    pageSize: String(formData.get("pageSize") ?? ""),
  });

  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  // Walk what the form parsed, not every key in SETTING_KEYS. Those two
  // lists are not the same: store.logoPath is a setting this form does not
  // own, and walking the keys wrote `undefined` for it, which took every save
  // on this screen down with a Prisma validation error.
  const values: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(parsed.data)) {
    const key = SETTING_KEYS[field as keyof typeof SETTING_KEYS];
    if (key) values[key] = value;
  }

  await writeSettings(values);

  // Everything cached reads the store name, currency or locale somewhere --
  // the header, product cards, the footer, prices on every page -- so this is
  // the one save that has to reach the whole site.
  updateTag(TAGS.settings);

  // The values themselves are not logged. Most of them are long, and the two
  // that matter are the ones a wrong save is noticed by.
  await recordActivity({
    actor: admin,
    entity: "setting",
    entityId: "store",
    message: `Saved the store settings: "${parsed.data.name}", ${parsed.data.currency} in ${parsed.data.locale}.`,
  });

  return succeeded("Settings saved.");
}

export async function saveOrderLimitsAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  // Owner-only: these ceilings are what stands between COD and a prank order.
  const admin = await requireOwner();

  const parsed = OrderLimitsSchema.safeParse({
    maxUnitsPerLine: String(formData.get("maxUnitsPerLine") ?? ""),
    maxUnitsPerOrder: String(formData.get("maxUnitsPerOrder") ?? ""),
    maxOrderTotalMinor: String(formData.get("maxOrderTotalMinor") ?? ""),
  });

  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  if (parsed.data.maxUnitsPerLine > parsed.data.maxUnitsPerOrder) {
    return failed("Check the highlighted fields.", {
      maxUnitsPerLine: "A line cannot hold more than the whole order allows",
    });
  }

  await writeSettings({
    [LIMIT_KEYS.maxUnitsPerLine]: parsed.data.maxUnitsPerLine,
    [LIMIT_KEYS.maxUnitsPerOrder]: parsed.data.maxUnitsPerOrder,
    [LIMIT_KEYS.maxOrderTotalMinor]: parsed.data.maxOrderTotalMinor,
  });

  await recordActivity({
    actor: admin,
    entity: "setting",
    entityId: "limits",
    message: `Set the order limits to ${parsed.data.maxUnitsPerLine} per line, ${parsed.data.maxUnitsPerOrder} per order, ${toMajor(parsed.data.maxOrderTotalMinor).toFixed(2)} maximum.`,
  });

  // No tag to invalidate: getOrderLimits() is deliberately uncached, so the
  // new ceiling applies to the next request. See lib/limits.ts.
  return succeeded("Order limits saved.");
}

/**
 * The shop's logo.
 *
 * Its own pair of actions rather than a field on the settings form: a file
 * input cannot be given a value, so a logo folded into that form would have to
 * be re-picked every time somebody changed the phone number.
 *
 * The path is a setting like any other, so the storefront picks it up through
 * the same cache tag, and the old file is deleted once nothing points at it.
 */
export async function uploadLogoAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireOwner();

  const file = formData.get("logo");
  if (!(file instanceof File) || file.size === 0) {
    return failed("Choose an image to upload.");
  }

  let path: string;
  try {
    path = await saveUpload(file, "brand");
  } catch (error) {
    if (error instanceof UploadError) return failed(error.message);
    throw error;
  }

  const { logoPath: previous } = await getSettings();
  await writeSettings({ [SETTING_KEYS.logoPath]: path });
  updateTag(TAGS.settings);

  if (previous && previous !== path) await deleteUploadedImage(previous);

  return succeeded("Logo updated. It is on the storefront now.");
}

/**
 * The tab icon.
 *
 * The same shape as the logo above, and for the same reason. It is stored as
 * webp like every other upload: every browser that is still shipping supports
 * a webp favicon, and converting means one pipeline rather than a second one
 * that has to understand .ico.
 */
export async function uploadFaviconAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireOwner();

  const file = formData.get("favicon");
  if (!(file instanceof File) || file.size === 0) {
    return failed("Choose an image to upload.");
  }

  let path: string;
  try {
    path = await saveUpload(file, "favicon");
  } catch (error) {
    if (error instanceof UploadError) return failed(error.message);
    throw error;
  }

  const { faviconPath: previous } = await getSettings();
  await writeSettings({ [SETTING_KEYS.faviconPath]: path });
  updateTag(TAGS.settings);

  if (previous && previous !== path) await deleteUploadedImage(previous);

  // Browsers hold on to a favicon hard, so say so rather than let the owner
  // think the upload failed when the old one is still in the tab.
  return succeeded("Favicon updated. Your browser may need a hard refresh.");
}

export async function removeFaviconAction(): Promise<void> {
  await requireOwner();

  const { faviconPath } = await getSettings();
  await writeSettings({ [SETTING_KEYS.faviconPath]: "" });
  updateTag(TAGS.settings);

  if (faviconPath) await deleteUploadedImage(faviconPath);
}

export async function removeLogoAction(): Promise<void> {
  await requireOwner();

  const { logoPath } = await getSettings();
  await writeSettings({ [SETTING_KEYS.logoPath]: "" });
  updateTag(TAGS.settings);

  // Nothing can reach the file once the setting is empty, so leaving it on
  // disk would be an orphan no screen could ever show or clear.
  if (logoPath) await deleteUploadedImage(logoPath);
}

/**
 * Outgoing mail.
 *
 * Owner-only, and for a different reason than the rest of this screen: these
 * are somebody else's mail credentials, and the shop's own name on whatever
 * is sent with them.
 *
 * Nothing to invalidate afterwards -- lib/mail.ts reads uncached, so turning
 * sending off takes effect on the next order rather than at the end of a
 * cache window.
 */
export async function saveMailSettingsAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireOwner();

  const parsed = MailSettingsSchema.safeParse({
    mode: String(formData.get("mode") ?? "off"),
    host: String(formData.get("host") ?? ""),
    port: String(formData.get("port") ?? ""),
    secure: formData.get("secure") === "on",
    user: String(formData.get("user") ?? ""),
    fromName: String(formData.get("fromName") ?? ""),
    fromAddress: String(formData.get("fromAddress") ?? ""),
    notifyAddress: String(formData.get("notifyAddress") ?? ""),
  });

  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  // A blank password field means "leave the stored one alone". The form can
  // never show the current password back, so treating blank as "clear it"
  // would wipe a working mail account every time somebody fixed a typo in the
  // from address. Clearing it is its own button.
  const typed = String(formData.get("password") ?? "");

  await writeMailSettings(parsed.data, typed === "" ? null : typed);

  // The host and the mode, never the password or whether one was typed: the
  // log is read by every admin who can reach it, and that is a credential.
  await recordActivity({
    actor: admin,
    entity: "setting",
    entityId: "mail",
    message: `Saved the email settings: sending ${parsed.data.mode}${parsed.data.host ? ` through ${parsed.data.host}:${parsed.data.port}` : ""}.`,
  });

  return succeeded(
    typed === ""
      ? "Email settings saved."
      : "Email settings saved, with the new password.",
  );
}

export async function clearMailPasswordAction(): Promise<void> {
  const admin = await requireOwner();
  await clearMailPassword();
  await recordActivity({
    actor: admin,
    entity: "setting",
    entityId: "mail",
    message: "Cleared the stored email password.",
  });
}

/**
 * What the shop says about itself to search engines, answer engines and
 * assistants.
 *
 * Owner-only like the rest of this screen: a verification code is a claim of
 * ownership over the domain, and the AI-crawler switch decides whether the
 * catalogue may be quoted at all.
 *
 * Writes the settings tag rather than a tag of its own. These values reach
 * the <head> of every page, robots.txt, the sitemap and /llms.txt, which is
 * to say everything -- there is nothing narrower to invalidate.
 */
export async function saveSeoSettingsAction(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const admin = await requireOwner();

  const parsed = SeoSettingsSchema.safeParse({
    twitterHandle: String(formData.get("twitterHandle") ?? ""),
    sameAs: String(formData.get("sameAs") ?? ""),
    googleVerification: String(formData.get("googleVerification") ?? ""),
    bingVerification: String(formData.get("bingVerification") ?? ""),
    allowAiCrawlers: formData.get("allowAiCrawlers") === "on",
    returnDays: String(formData.get("returnDays") ?? "0"),
    deliveryMinDays: String(formData.get("deliveryMinDays") ?? "0"),
    deliveryMaxDays: String(formData.get("deliveryMaxDays") ?? "0"),
  });

  if (!parsed.success) {
    return failed("Check the highlighted fields.", fieldErrors(parsed.error));
  }

  const values: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(parsed.data)) {
    const key = SEO_KEYS[field as keyof typeof SEO_KEYS];
    if (key) values[key] = value;
  }

  await writeSettings(values);
  updateTag(TAGS.settings);

  await recordActivity({
    actor: admin,
    entity: "setting",
    entityId: "seo",
    message: `Saved the search and AI settings. AI crawlers are ${parsed.data.allowAiCrawlers ? "allowed" : "refused"}.`,
  });

  return succeeded("Search and AI settings saved.");
}

/**
 * Sends one test message to the admin who clicked the button.
 *
 * Deliberately not to a typed address: a button that posts mail from the
 * shop's server to anywhere you name is a spam relay with a nice label on it.
 */
export async function sendTestEmailAction(): Promise<ActionState> {
  const admin = await requireOwner();

  try {
    const detail = await sendTestMail(admin.email);
    return succeeded(`Sent to ${admin.email} -- ${detail}.`);
  } catch (error) {
    return failed(
      error instanceof Error
        ? `Could not send: ${error.message}`
        : "Could not send that test email.",
    );
  }
}
