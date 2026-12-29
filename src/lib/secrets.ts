import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";

/**
 * Encryption for the handful of settings that are credentials rather than
 * configuration -- today, the SMTP password.
 *
 * The shop owner types a password for somebody else's mail server into an
 * admin form, and it has to be usable again later, so it cannot be hashed the
 * way an admin's own password is. Storing it in plain text would mean a
 * database dump, a backup on a laptop or a careless `SELECT *` hands over a
 * working mail account -- one that can send mail as the shop.
 *
 * AES-256-GCM, so the ciphertext is authenticated: a row somebody edited by
 * hand fails to decrypt instead of quietly turning into a wrong password.
 */

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12; // 96 bits, what GCM is specified for.
const PREFIX = "enc.v1";

/**
 * The key is derived from SESSION_SECRET rather than being its own variable.
 *
 * One secret to deploy, and it is already required to boot. The cost is
 * explicit: **rotating SESSION_SECRET makes every stored credential
 * undecryptable**, and the SMTP password has to be typed in again. That is
 * also the honest behaviour -- a rotated secret should invalidate what the
 * old one protected -- and the screen says so when it cannot decrypt.
 *
 * The `info` string keeps this key distinct from the one signing sessions, so
 * the two uses can never be confused for each other.
 */
function key(): Buffer {
  const secret = process.env["SESSION_SECRET"];
  if (!secret || secret.length < 32) {
    throw new Error(
      "SESSION_SECRET must be set, and at least 32 characters, to store credentials.",
    );
  }
  return Buffer.from(
    hkdfSync("sha256", secret, "ecomm.settings.v1", "settings-encryption", 32),
  );
}

export function encryptSecret(plain: string): string {
  if (plain === "") return "";

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);

  return [
    PREFIX,
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    body.toString("base64"),
  ].join(".");
}

/**
 * Returns null rather than throwing when the value cannot be read: a rotated
 * SESSION_SECRET or a hand-edited row is a configuration problem the settings
 * screen should explain, not a 500 on whatever page happened to send mail.
 */
export function decryptSecret(stored: string): string | null {
  if (!stored) return null;

  // The prefix has a dot in it, so the value splits into five parts, not
  // four: "enc", "v1", and then the three base64 fields. Base64 never
  // contains a dot, so the count is exact.
  const parts = stored.split(".");
  if (parts.length !== 5) return null;

  const [scheme, version, iv, tag, body] = parts;
  if (`${scheme}.${version}` !== PREFIX || !iv || !tag || !body) return null;

  try {
    const decipher = createDecipheriv(
      ALGORITHM,
      key(),
      Buffer.from(iv, "base64"),
    );
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return (
      decipher.update(Buffer.from(body, "base64")).toString("utf8") +
      decipher.final("utf8")
    );
  } catch {
    return null;
  }
}

/** Whether a stored value is one of ours, for a screen that wants to say so. */
export function isEncrypted(stored: string): boolean {
  return stored.startsWith(`${PREFIX}.`);
}
