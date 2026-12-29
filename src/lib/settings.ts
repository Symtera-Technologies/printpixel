import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { prisma } from "./prisma";

/**
 * Store settings live in a key/value table so the admin can change them without
 * a deploy. Reads are cached under the "settings" tag; the settings screen calls
 * updateTag("settings") after saving.
 */

export type StoreSettings = {
  name: string;
  tagline: string;
  currency: string;
  locale: string;
  country: string;
  supportEmail: string;
  phone: string;
  /** Shown in the footer's contact block. Free text, one or more lines. */
  address: string;
  /**
   * WhatsApp number in international form, DIGITS ONLY -- wa.me rejects
   * spaces, dashes and a leading +. "" turns the floating button off.
   */
  whatsappNumber: string;
  /** Prefilled first message. "" sends the customer in with an empty box. */
  whatsappMessage: string;
  shippingFlatMinor: number;
  shippingFreeThresholdMinor: number;
  codNote: string;
  pageSize: number;
  /** "" when the shop has no logo and the name is shown instead. */
  logoPath: string;
  /**
   * How wide the logo is drawn in the header, in CSS pixels.
   *
   * Width rather than height because a wordmark is wide: the header used to
   * pin the height at 40px, which left a 512x160 mark 128px across and
   * looking lost beside the nav. Height follows from the image's own
   * proportions, capped by the header so a square logo cannot push the nav
   * open. 0 means "use the default".
   */
  logoWidth: number;
  /** "" falls back to "(c) <year> <shop name>. All rights reserved." */
  copyrightNote: string;
  /**
   * The tab icon. "" leaves the built-in default in place.
   *
   * Separate from the logo rather than derived from it: a wordmark shrunk to
   * 32px is a smudge, so a shop with a wide logo needs a different image here,
   * not the same one scaled down.
   */
  faviconPath: string;
};

export const SETTING_KEYS = {
  name: "store.name",
  tagline: "store.tagline",
  currency: "store.currency",
  locale: "store.locale",
  country: "store.country",
  supportEmail: "store.supportEmail",
  phone: "store.phone",
  address: "store.address",
  whatsappNumber: "store.whatsappNumber",
  whatsappMessage: "store.whatsappMessage",
  shippingFlatMinor: "shipping.flatMinor",
  shippingFreeThresholdMinor: "shipping.freeThresholdMinor",
  codNote: "checkout.codNote",
  pageSize: "catalog.pageSize",
  logoPath: "store.logoPath",
  logoWidth: "store.logoWidth",
  copyrightNote: "store.copyrightNote",
  faviconPath: "store.faviconPath",
} as const satisfies Record<keyof StoreSettings, string>;

/** Used when the table has no row for a key, so the store never renders blank. */
export const SETTING_DEFAULTS: StoreSettings = {
  name: "Print Pixel",
  tagline: "Custom printing for businesses, events and everyday brands.",
  currency: "USD",
  locale: "en",
  country: "US",
  supportEmail: "",
  phone: "",
  address: "",
  whatsappNumber: "",
  whatsappMessage: "",
  shippingFlatMinor: 0,
  shippingFreeThresholdMinor: 0,
  codNote: "Pay the courier when your order arrives.",
  pageSize: 12,
  logoPath: "",
  logoWidth: 128,
  copyrightNote: "",
  faviconPath: "",
};

/**
 * Writes a batch of settings as JSON, in one transaction.
 *
 * JSON rather than the bare value so a reader can tell a stored `false` from
 * an absent key, and one transaction because a half-saved screen is worse than
 * a refused one: /admin/settings would show the new store name beside the old
 * currency, and the storefront would render exactly that.
 *
 * Shared by /admin/settings and /admin/home, which write different keys of the
 * same table. Invalidating the right tag is the caller's job -- only the caller
 * knows which keys it touched.
 */
export async function writeSettings(
  values: Record<string, unknown>,
): Promise<void> {
  // A key whose value is undefined means the caller built this map from the
  // wrong list -- JSON.stringify(undefined) is undefined, and Prisma reports
  // it as a missing column three layers down. Say so here instead.
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) {
      throw new Error(`Refusing to write setting "${key}" with no value.`);
    }
  }

  await prisma.$transaction(
    Object.entries(values).map(([key, value]) =>
      prisma.setting.upsert({
        where: { key },
        create: { key, value: JSON.stringify(value) },
        update: { value: JSON.stringify(value) },
      }),
    ),
  );
}

export async function getSettings(): Promise<StoreSettings> {
  "use cache";
  cacheTag("settings");
  cacheLife("hours");

  const rows = await prisma.setting.findMany({
    select: { key: true, value: true },
  });

  const byKey = new Map(rows.map((row) => [row.key, row.value]));
  const settings = { ...SETTING_DEFAULTS };

  for (const [field, key] of Object.entries(SETTING_KEYS) as [
    keyof StoreSettings,
    string,
  ][]) {
    const raw = byKey.get(key);
    if (raw === undefined) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // A hand-edited row that is not valid JSON: treat it as a plain string.
      parsed = raw;
    }

    const fallback = SETTING_DEFAULTS[field];
    if (typeof fallback === "number") {
      const asNumber = Number(parsed);
      if (Number.isFinite(asNumber)) {
        (settings[field] as number) = asNumber;
      }
    } else if (typeof parsed === "string") {
      (settings[field] as string) = parsed;
    }
  }

  return settings;
}
