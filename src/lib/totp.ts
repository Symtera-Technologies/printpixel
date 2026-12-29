import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Time-based one-time passwords, RFC 6238, for admin sign-in.
 *
 * No dependency: a TOTP is an HMAC, a truncation and a modulo, and node:crypto
 * already has the HMAC. Pinned to the parameters every authenticator app
 * assumes by default -- SHA-1, six digits, a thirty-second step. They are not
 * configurable here because anything else has to be set up by hand in the app,
 * and most apps will not offer it.
 *
 * Nothing in this file touches the database or the stored secret; it is pure
 * so the RFC's own test vectors can be run against it (tests/unit/totp.test.ts).
 */

const DIGITS = 6;
const STEP_SECONDS = 30;

/** RFC 4648 base32, which is the only encoding authenticator apps accept. */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** 20 random bytes: the HMAC-SHA1 block size, and what RFC 4226 asks for. */
export function generateSecret(): string {
  return base32Encode(randomBytes(20));
}

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  // The leftover bits are padded with zeros rather than dropped, so a secret
  // whose length is not a multiple of 5 bytes still round-trips.
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];

  return out;
}

/**
 * Null when the text is not base32.
 *
 * Spaces, dashes, padding and case are all forgiven: this reads a key that a
 * person may have typed, and every app prints it grouped for exactly that.
 */
export function base32Decode(text: string): Buffer | null {
  const clean = text.replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  if (clean === "") return null;

  let bits = 0;
  let value = 0;
  const out: number[] = [];

  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index === -1) return null;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }

  return Buffer.from(out);
}

/** Which thirty-second step a moment falls in. */
export function currentStep(now: number = Date.now()): number {
  return Math.floor(now / 1000 / STEP_SECONDS);
}

function codeAtStep(key: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(Math.floor(step / 2 ** 32), 0);
  counter.writeUInt32BE(step >>> 0, 4);

  const digest = createHmac("sha1", key).update(counter).digest();
  // Dynamic truncation: the low nibble of the last byte picks where to read
  // the four bytes from, and the top bit is cleared so the result is the same
  // on a platform that would read it as signed.
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary = digest.readUInt32BE(offset) & 0x7fffffff;

  return String(binary % 10 ** DIGITS).padStart(DIGITS, "0");
}

/** The code for one step, for tests and for nothing else. */
export function totpAt(secretBase32: string, step: number): string | null {
  const key = base32Decode(secretBase32);
  return key && key.length > 0 ? codeAtStep(key, step) : null;
}

/**
 * The step a code belongs to, or null if it belongs to none of them.
 *
 * One step either side of now, because phone clocks drift and because people
 * type the last digit as the code rolls over. That makes a code good for
 * ninety seconds, so the matched step is returned rather than a boolean: the
 * caller stores it and passes it back as `afterStep`, which is what stops a
 * code being spent twice inside its own lifetime.
 */
export function verifyTotp(
  secretBase32: string,
  code: string,
  {
    now = Date.now(),
    afterStep = -1,
  }: { now?: number; afterStep?: number } = {},
): number | null {
  const key = base32Decode(secretBase32);
  if (!key || key.length === 0) return null;

  const typed = code.replace(/\D/g, "");
  if (typed.length !== DIGITS) return null;

  const centre = currentStep(now);
  for (const step of [centre, centre - 1, centre + 1]) {
    if (step <= afterStep) continue;
    if (sameCode(codeAtStep(key, step), typed)) return step;
  }

  return null;
}

function sameCode(expected: string, typed: string): boolean {
  const left = Buffer.from(expected);
  const right = Buffer.from(typed);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * The `otpauth://` URI an authenticator app reads.
 *
 * Built by hand rather than with URLSearchParams, which encodes a space as `+`
 * -- and a shop called "My Vitals" would then be enrolled as "My+Vitals".
 */
export function otpauthUri({
  secret,
  account,
  issuer,
}: {
  secret: string;
  account: string;
  issuer: string;
}): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const query = [
    `secret=${secret}`,
    `issuer=${encodeURIComponent(issuer)}`,
    "algorithm=SHA1",
    `digits=${DIGITS}`,
    `period=${STEP_SECONDS}`,
  ].join("&");

  return `otpauth://totp/${label}?${query}`;
}
