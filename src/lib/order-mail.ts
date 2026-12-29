import "server-only";
import { printLabel } from "./artwork-rules";
import { formatMoney } from "./money";
import { readMailSettings, sendMail, type MailMessage } from "./mail";
import { prisma } from "./prisma";
import { SETTING_DEFAULTS, SETTING_KEYS } from "./settings";
import { siteUrl } from "./site-url";

/**
 * The emails an order sends: a confirmation when it is placed, a note when it
 * ships, and a note when it is cancelled.
 *
 * Plain text, on purpose. A cash-on-delivery confirmation is a short list of
 * facts -- what was ordered, what the courier will collect, where to look it
 * up again -- and plain text arrives intact through every client, needs no
 * image hosting, and cannot be mistaken for a phishing template.
 *
 * Nothing here may break the thing that triggered it. Each function is called
 * after its transaction has committed, swallows its own errors, and records
 * what happened as an OrderEvent so the admin can see on the order itself
 * whether the customer was told.
 */

type Kind = "PLACED" | "SHIPPED" | "CANCELLED";

const ORDER_SELECT = {
  id: true,
  number: true,
  customerName: true,
  email: true,
  subtotalMinor: true,
  shippingMinor: true,
  totalMinor: true,
  paymentMethod: true,
  paymentStatus: true,
  trackingCarrier: true,
  trackingNumber: true,
  trackingUrl: true,
  items: {
    select: {
      productName: true,
      variantLabel: true,
      qty: true,
      lineTotalMinor: true,
      notes: true,
      prints: {
        orderBy: { position: "asc" },
        select: { sideLabel: true, placement: true },
      },
    },
  },
} as const;

type MailableOrder = {
  id: string;
  number: string;
  customerName: string;
  email: string;
  subtotalMinor: number;
  shippingMinor: number;
  totalMinor: number;
  paymentMethod: string;
  paymentStatus: string;
  trackingCarrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  items: {
    productName: string;
    variantLabel: string;
    qty: number;
    lineTotalMinor: number;
    notes: string | null;
    prints: { sideLabel: string; placement: string }[];
  }[];
};

type StoreBits = {
  name: string;
  currency: string;
  locale: string;
  supportEmail: string;
  codNote: string;
};

/**
 * The handful of store settings an email needs, read directly rather than
 * through getSettings().
 *
 * getSettings() is a `use cache` function, and these messages are composed
 * inside an `after()` callback once the response has gone out -- no render,
 * nothing to cache for, and a fresh read is one small query.
 */
async function storeBits(): Promise<StoreBits> {
  const wanted = {
    name: SETTING_KEYS.name,
    currency: SETTING_KEYS.currency,
    locale: SETTING_KEYS.locale,
    supportEmail: SETTING_KEYS.supportEmail,
    codNote: SETTING_KEYS.codNote,
  } as const;

  const rows = await prisma.setting.findMany({
    where: { key: { in: Object.values(wanted) } },
    select: { key: true, value: true },
  });
  const byKey = new Map(rows.map((row) => [row.key, row.value]));

  const read = (key: string, fallback: string) => {
    const raw = byKey.get(key);
    if (raw === undefined) return fallback;
    try {
      const parsed: unknown = JSON.parse(raw);
      return typeof parsed === "string" ? parsed : fallback;
    } catch {
      return raw;
    }
  };

  return {
    name: read(wanted.name, SETTING_DEFAULTS.name),
    currency: read(wanted.currency, SETTING_DEFAULTS.currency),
    locale: read(wanted.locale, SETTING_DEFAULTS.locale),
    supportEmail: read(wanted.supportEmail, SETTING_DEFAULTS.supportEmail),
    codNote: read(wanted.codNote, SETTING_DEFAULTS.codNote),
  };
}

function lookupUrl(number: string): string {
  // lib/site-url.ts, not a local read with a local fallback: this link leaves
  // the building, so a forgotten SITE_URL has to fail in production instead
  // of mailing a customer a localhost address.
  const base = siteUrl();
  // The receipt itself is held by a cookie this browser may not have -- the
  // email is read on a phone as often as not -- so the link goes to the
  // lookup, which grants that cookie back from the number and the email.
  return `${base}/order/lookup?number=${encodeURIComponent(number)}`;
}

/**
 * Nothing a shopper typed may add lines to a message the shop signs.
 *
 * The checkout schema now refuses a multi-line name, so this is the second
 * belt -- and it is the one that matters for rows written by an older build,
 * because the shipped and cancelled notices compose from storage months later.
 * Without it, a name carrying CRLF puts the sender's own sentences into a
 * plain-text mail that arrives from the shop's From address, addressed to
 * whoever they named. The cost of being sure is one replace per email.
 */
function oneLine(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim();
}

/** Exported for tests/unit/order-mail.test.ts; everything else calls notify(). */
export function compose(
  kind: Kind,
  order: MailableOrder,
  store: StoreBits,
): MailMessage {
  const money = (minor: number) =>
    formatMoney(minor, store.currency, store.locale);

  // Each line, then what is printed on it, in the words the shopper chose
  // from: "Front, centre chest". The pictures are on the receipt page; an
  // email that needs an image to say what was ordered says nothing when the
  // image is blocked.
  const lines = order.items.flatMap((item) => [
    `  ${item.qty} x ${item.productName}${
      item.variantLabel ? ` (${item.variantLabel})` : ""
    } -- ${money(item.lineTotalMinor)}`,
    ...item.prints.map(
      (print) => `      Printed: ${oneLine(printLabel(print))}`,
    ),
    // The shopper's own words, so the same one-line rule as their name: a
    // note with line breaks in it must not write lines of this message.
    ...(item.notes ? [`      Your note: ${oneLine(item.notes)}`] : []),
  ]);

  const totals = [
    `  Subtotal: ${money(order.subtotalMinor)}`,
    `  Shipping: ${order.shippingMinor === 0 ? "free" : money(order.shippingMinor)}`,
    `  Total: ${money(order.totalMinor)}`,
  ];

  const collect =
    order.paymentMethod === "COD" && order.paymentStatus === "UNPAID"
      ? `The courier will collect ${money(order.totalMinor)} on delivery.`
      : "";

  /**
   * The tracking block, for the shipping notice.
   *
   * Each line is only there if the shop has that fact: plenty of couriers
   * give a number and no website, and one that gives neither still gets the
   * parcel there. An empty list leaves the message exactly as it was.
   */
  const tracking = [
    order.trackingCarrier ? `Carrier: ${order.trackingCarrier}` : "",
    order.trackingNumber ? `Tracking number: ${order.trackingNumber}` : "",
    order.trackingUrl ? `Track it: ${order.trackingUrl}` : "",
  ].filter((line) => line !== "");

  const sign = [
    "",
    `Look your order up any time: ${lookupUrl(order.number)}`,
    store.supportEmail ? `Questions? Write to ${store.supportEmail}.` : "",
    "",
    `-- ${store.name}`,
  ].filter((line) => line !== "");

  const head =
    kind === "PLACED"
      ? [
          `Hello ${oneLine(order.customerName)},`,
          "",
          `Thank you -- we have your order ${order.number}.`,
          "",
          "What you ordered:",
          ...lines,
          "",
          ...totals,
          "",
          collect,
          store.codNote,
        ]
      : kind === "SHIPPED"
        ? [
            `Hello ${oneLine(order.customerName)},`,
            "",
            `Order ${order.number} is on its way.`,
            "",
            "In the parcel:",
            ...lines,
            "",
            // Whatever the courier gave the shop, where there is any of it.
            // The blank entries are tidied up by the \n{3,} collapse below,
            // so a missing carrier does not leave a hole in the message.
            ...tracking,
            "",
            collect,
          ]
        : [
            `Hello ${oneLine(order.customerName)},`,
            "",
            `Order ${order.number} has been cancelled, and nothing will be collected for it.`,
            "",
            "If that is a surprise, reply to this message and we will sort it out.",
          ];

  const subject =
    kind === "PLACED"
      ? `${store.name}: order ${order.number} confirmed`
      : kind === "SHIPPED"
        ? `${store.name}: order ${order.number} has shipped`
        : `${store.name}: order ${order.number} cancelled`;

  return {
    to: order.email,
    subject,
    text: [...head.filter((line) => line !== undefined), ...sign]
      .join("\n")
      // The optional lines above are left empty rather than spliced out, so
      // tidy up the blank runs they leave behind.
      .replace(/\n{3,}/g, "\n\n")
      .concat("\n"),
  };
}

const WHAT: Record<Kind, string> = {
  PLACED: "order confirmation",
  SHIPPED: "shipping notice",
  CANCELLED: "cancellation notice",
};

/**
 * Sends one of the three order emails, and records the attempt.
 *
 * Returns nothing: every caller has already saved the thing that matters, and
 * none of them has anything useful to do about a mail server. What the admin
 * needs is the order's own history, which is what this writes.
 */
async function notify(number: string, kind: Kind): Promise<void> {
  try {
    const mail = await readMailSettings();
    // Nothing to say, and no event worth writing: email is simply not set up.
    if (mail.mode === "off") return;

    const order = await prisma.order.findUnique({
      where: { number },
      select: ORDER_SELECT,
    });
    if (!order) return;

    const store = await storeBits();
    const message = compose(kind, order, store);

    const result = await sendMail(message);

    await record(
      order.id,
      result.ok
        ? `${capital(WHAT[kind])} emailed to ${order.email} -- ${result.detail}.`
        : `Could not email the ${WHAT[kind]} to ${order.email}: ${result.detail}.`,
    );

    // A copy for the shop's own inbox, for new orders only: a merchant wants
    // to know an order arrived, not to be told three times about each one.
    if (kind === "PLACED" && mail.notifyAddress) {
      const copy = await sendMail({
        to: mail.notifyAddress,
        subject: `New order ${order.number} -- ${formatMoney(order.totalMinor, store.currency, store.locale)}`,
        text: `${oneLine(order.customerName)} <${order.email}> placed order ${order.number}.\n\n${message.text}`,
      });
      await record(
        order.id,
        copy.ok
          ? `Copy sent to ${mail.notifyAddress} -- ${copy.detail}.`
          : `Could not send the shop's copy to ${mail.notifyAddress}: ${copy.detail}.`,
      );
    }
  } catch (error) {
    // Composing or recording failed, which is a bug rather than a mail
    // problem. It still must not surface on the customer's page.
    console.error(`[order-mail] ${kind} ${number}:`, error);
  }
}

async function record(orderId: string, message: string): Promise<void> {
  await prisma.orderEvent.create({
    data: { orderId, type: "EMAIL", message },
  });
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function sendOrderPlacedMail(number: string): Promise<void> {
  return notify(number, "PLACED");
}

export function sendOrderShippedMail(number: string): Promise<void> {
  return notify(number, "SHIPPED");
}

export function sendOrderCancelledMail(number: string): Promise<void> {
  return notify(number, "CANCELLED");
}

/**
 * The "send a test email" button on the settings screen.
 *
 * Addressed to the admin who clicked it rather than to a typed address, so the
 * button cannot be used to post mail to a stranger from the shop's server.
 */
export async function sendTestMail(to: string): Promise<string> {
  const store = await storeBits();
  const result = await sendMail({
    to,
    subject: `${store.name}: test email`,
    text: [
      "This is the test email from the shop's settings screen.",
      "",
      "If you are reading it, orders can send their confirmations through this",
      "mail server too.",
      "",
      `-- ${store.name}`,
      "",
    ].join("\n"),
  });

  if (!result.ok) throw new Error(result.detail);
  return result.detail;
}
