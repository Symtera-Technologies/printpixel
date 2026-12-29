import "server-only";
import { connection } from "next/server";
import nodemailer from "nodemailer";
import { prisma } from "./prisma";
import { decryptSecret, encryptSecret, isEncrypted } from "./secrets";
import { writeSettings } from "./settings";

/**
 * Outgoing mail, configured from the admin rather than from the environment.
 *
 * The shop owner brings their own SMTP -- their host's mailbox, a transactional
 * provider, whatever they already pay for -- so the credentials live in the
 * settings table like everything else that changes without a deploy. The
 * password is the exception to "settings are plain rows": it is encrypted (see
 * lib/secrets.ts).
 *
 * Read uncached, with `await connection()`. Mail settings are credentials and
 * a kill switch; a cached copy would keep sending through a server the owner
 * has just turned off.
 */

/**
 * `off` sends nothing at all. `log` writes the message to the server log and
 * records it as sent, which is how the test harnesses exercise the whole path
 * without a mail server and without posting anything to a real inbox. `smtp`
 * is the real thing.
 */
export type MailMode = "off" | "log" | "smtp";

export type MailSettings = {
  mode: MailMode;
  host: string;
  port: number;
  /** Implicit TLS (465). Port 587 negotiates STARTTLS with this off. */
  secure: boolean;
  user: string;
  fromName: string;
  fromAddress: string;
  /** Optional second copy of every new order, for the shop's own inbox. */
  notifyAddress: string;
  /** Whether a password is stored, never the password itself. */
  hasPassword: boolean;
  /** True when a stored password exists but will not decrypt. */
  passwordUnreadable: boolean;
};

export const MAIL_KEYS = {
  mode: "mail.mode",
  host: "mail.host",
  port: "mail.port",
  secure: "mail.secure",
  user: "mail.user",
  password: "mail.password",
  fromName: "mail.fromName",
  fromAddress: "mail.fromAddress",
  notifyAddress: "mail.notifyAddress",
} as const;

const DEFAULTS: MailSettings = {
  mode: "off",
  host: "",
  port: 587,
  secure: false,
  user: "",
  fromName: "",
  fromAddress: "",
  notifyAddress: "",
  hasPassword: false,
  passwordUnreadable: false,
};

function parse(raw: string | undefined): unknown {
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

async function readRows(): Promise<Map<string, string>> {
  const rows = await prisma.setting.findMany({
    where: { key: { in: Object.values(MAIL_KEYS) } },
    select: { key: true, value: true },
  });
  return new Map(rows.map((row) => [row.key, row.value]));
}

/**
 * For a page or a form: `connection()` marks the read as request-time, so a
 * prerender cannot bake a copy of the shop's mail configuration into a static
 * page.
 */
export async function getMailSettings(): Promise<MailSettings> {
  await connection();
  return readMailSettings();
}

/**
 * The same read, for sending.
 *
 * Without `connection()`, because a send happens inside an `after()` callback
 * where the request is already over -- and there is nothing to mark dynamic
 * there in any case, since no page renders from this.
 */
export async function readMailSettings(): Promise<MailSettings> {
  const rows = await readRows();
  const text = (key: string, fallback: string) => {
    const value = parse(rows.get(key));
    return typeof value === "string" ? value : fallback;
  };

  const mode = text(MAIL_KEYS.mode, DEFAULTS.mode);
  const port = Number(parse(rows.get(MAIL_KEYS.port)) ?? DEFAULTS.port);
  const stored = rows.get(MAIL_KEYS.password);
  const password = stored ? String(parse(stored) ?? "") : "";

  return {
    mode: mode === "log" || mode === "smtp" ? mode : "off",
    host: text(MAIL_KEYS.host, DEFAULTS.host),
    port: Number.isFinite(port) ? port : DEFAULTS.port,
    secure: parse(rows.get(MAIL_KEYS.secure)) === true,
    user: text(MAIL_KEYS.user, DEFAULTS.user),
    fromName: text(MAIL_KEYS.fromName, DEFAULTS.fromName),
    fromAddress: text(MAIL_KEYS.fromAddress, DEFAULTS.fromAddress),
    notifyAddress: text(MAIL_KEYS.notifyAddress, DEFAULTS.notifyAddress),
    hasPassword: password !== "",
    passwordUnreadable:
      password !== "" &&
      (!isEncrypted(password) || decryptSecret(password) === null),
  };
}

/**
 * Saves the configuration. The password is written only when one was typed:
 * an empty field means "keep what is stored", because the form can never show
 * the current value back and a blank input must not wipe it by accident.
 * Clearing it is its own explicit action.
 */
export async function writeMailSettings(
  values: Omit<MailSettings, "hasPassword" | "passwordUnreadable">,
  password: string | null,
): Promise<void> {
  const toWrite: Record<string, unknown> = {
    [MAIL_KEYS.mode]: values.mode,
    [MAIL_KEYS.host]: values.host,
    [MAIL_KEYS.port]: values.port,
    [MAIL_KEYS.secure]: values.secure,
    [MAIL_KEYS.user]: values.user,
    [MAIL_KEYS.fromName]: values.fromName,
    [MAIL_KEYS.fromAddress]: values.fromAddress,
    [MAIL_KEYS.notifyAddress]: values.notifyAddress,
  };
  if (password !== null) {
    toWrite[MAIL_KEYS.password] =
      password === "" ? "" : encryptSecret(password);
  }
  await writeSettings(toWrite);
}

/** Forgets the stored password without touching the rest of the settings. */
export async function clearMailPassword(): Promise<void> {
  await writeSettings({ [MAIL_KEYS.password]: "" });
}

// --------------------------------------------------------------- sending

export type MailMessage = {
  to: string;
  subject: string;
  text: string;
};

export type MailResult =
  { ok: true; detail: string } | { ok: false; detail: string };

/**
 * Sends one message, and never throws.
 *
 * Every caller is already holding something that matters -- an order that has
 * just been placed, a parcel marked shipped -- and none of that may be lost
 * because a mail server refused a connection. The result is returned so the
 * caller can record what happened in the order's history, where somebody can
 * see it.
 */
export async function sendMail(message: MailMessage): Promise<MailResult> {
  let settings: MailSettings;
  try {
    settings = await readMailSettings();
  } catch (error) {
    return { ok: false, detail: reason(error) };
  }

  if (settings.mode === "off") {
    return { ok: false, detail: "email is turned off in the settings" };
  }
  if (!settings.fromAddress) {
    return { ok: false, detail: "no from address is configured" };
  }
  if (!message.to) {
    return { ok: false, detail: "no address to send to" };
  }

  // Strips the quote that would end the display name early, and every control
  // character that could fold a new header onto the end of this one. The
  // schema refuses both on the way in; this is the belt for a row written
  // before it did, and it keeps header safety out of nodemailer's internals.
  const from = settings.fromName
    ? `"${settings.fromName.replace(/["\u0000-\u001f\u007f]/g, "")}" <${settings.fromAddress}>`
    : settings.fromAddress;

  if (settings.mode === "log") {
    // The whole path runs except the socket. The harnesses rely on this, and
    // so does anybody developing without a mail server to hand.
    console.log(
      `[mail:log] to=${message.to} from=${from} subject=${JSON.stringify(message.subject)}`,
    );
    return { ok: true, detail: `written to the log (${message.to})` };
  }

  if (!settings.host) {
    return { ok: false, detail: "no SMTP host is configured" };
  }

  const stored = (await readRows()).get(MAIL_KEYS.password);
  const raw = stored ? String(parse(stored) ?? "") : "";
  // An empty row means "no password", not "unreadable". decryptSecret() cannot
  // tell those apart -- it returns null for both -- so a server that needs no
  // login, or one whose password was just forgotten, would otherwise be
  // refused here and never dialled. readMailSettings() already guards this
  // way; the send path did not.
  const password = raw === "" ? "" : decryptSecret(raw);
  if (password === null) {
    return {
      ok: false,
      detail:
        "the stored SMTP password could not be read -- set it again on the settings screen",
    };
  }

  try {
    const transport = nodemailer.createTransport({
      host: settings.host,
      port: settings.port,
      secure: settings.secure,
      ...(settings.user
        ? { auth: { user: settings.user, pass: password ?? "" } }
        : {}),
      // A mail server that hangs must not hold a request open: the order is
      // already saved, and the customer is waiting for a page.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });

    const info = await transport.sendMail({
      from,
      to: message.to,
      subject: message.subject,
      text: message.text,
    });

    return {
      ok: true,
      detail: `accepted by ${settings.host} (${info.messageId})`,
    };
  } catch (error) {
    return { ok: false, detail: reason(error) };
  }
}

/** A message a shop owner can act on, with no stack trace and no credentials. */
function reason(error: unknown): string {
  if (!(error instanceof Error)) return "unknown error";
  const code = (error as NodeJS.ErrnoException).code ?? "";
  const raw = code ? `${code}: ${error.message}` : error.message;
  const hint = advice(code, error.message);
  return hint ? `${raw} -- ${hint}` : raw;
}

/**
 * What to do about the failures that never get as far as a conversation with
 * the mail server. "ETIMEDOUT: Greeting never received" is the one a shop
 * owner meets most and the one that says least: it means the socket opened
 * and nothing came back.
 *
 * The codes are nodemailer's own and are not the ones their names suggest --
 * a refused connection arrives as ESOCKET, a bad host name as EDNS -- so each
 * was read off a real socket rather than guessed. The raw code stays in front
 * of this text: it is what a host's support desk will ask for.
 */
function advice(code: string, message: string): string {
  if (code === "ETIMEDOUT" && /greeting/i.test(message)) {
    return 'the server took the connection and then never introduced itself, which is exactly what port 465 looks like to a client expecting plain text. Either turn "connect with TLS from the start" on for 465, or use port 587 with it off. If those already agree, your host is filtering outgoing mail.';
  }
  if (code === "ETIMEDOUT") {
    return "nothing answered on that port. Hosts commonly block outgoing mail -- ask yours to open it, or use the port they tell you to use.";
  }
  if (code === "ESOCKET") {
    return "nothing is listening on that host and port. Check both against what your mail provider gave you.";
  }
  if (code === "EDNS") {
    return "that host name does not resolve. Check it for a typo.";
  }
  if (code === "EAUTH") {
    return "the username or password was rejected. A provider with two-step sign-in usually wants an app password here, not the mailbox one.";
  }
  return "";
}
