import test from "node:test";
import assert from "node:assert/strict";
import {
  base32Decode,
  base32Encode,
  currentStep,
  otpauthUri,
  totpAt,
  verifyTotp,
} from "../../src/lib/totp.ts";

/**
 * The RFC 6238 Appendix B vectors, which is the whole point of keeping
 * lib/totp.ts free of the database: if these pass, every authenticator app
 * agrees with us.
 *
 * The published values are the eight-digit variants. Six digits is the same
 * truncation taken mod 10^6, so the expectation is their last six -- the one
 * place in this file where something is derived rather than quoted.
 */
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));

const VECTORS: Array<[seconds: number, eightDigits: string]> = [
  [59, "94287082"],
  [1111111109, "07081804"],
  [1111111111, "14050471"],
  [1234567890, "89005924"],
  [2000000000, "69279037"],
  [20000000000, "65353130"],
];

test("matches the RFC 6238 test vectors", () => {
  assert.equal(RFC_SECRET, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");

  for (const [seconds, eight] of VECTORS) {
    const step = currentStep(seconds * 1000);
    assert.equal(totpAt(RFC_SECRET, step), eight.slice(-6), `T=${seconds}`);
  }
});

test("base32 round-trips, and forgives how a key gets typed", () => {
  const bytes = Buffer.from([0x00, 0xff, 0x10, 0x7f, 0x80, 0x01, 0x42]);
  const encoded = base32Encode(bytes);

  assert.deepEqual(base32Decode(encoded), bytes);
  assert.deepEqual(base32Decode(encoded.toLowerCase()), bytes);
  assert.deepEqual(
    base32Decode((encoded.match(/.{1,4}/g) ?? []).join(" ")),
    bytes,
  );
  assert.deepEqual(base32Decode(`${encoded}======`), bytes);
});

test("base32 refuses what is not base32", () => {
  // 0, 1, 8 and 9 are not in the alphabet, which is what catches a key typed
  // with an O for a zero.
  for (const bad of ["ABC0", "ABC1", "ABC8", "ABC9", "AB CD!", ""]) {
    assert.equal(base32Decode(bad), null, bad);
  }
});

test("accepts one step either side of now, and no further", () => {
  const step = currentStep(1700000000000);
  const now = step * 30_000;

  for (const offset of [-1, 0, 1]) {
    const code = totpAt(RFC_SECRET, step + offset);
    assert.ok(code);
    assert.equal(
      verifyTotp(RFC_SECRET, code, { now }),
      step + offset,
      `offset ${offset}`,
    );
  }

  for (const offset of [-2, 2]) {
    const code = totpAt(RFC_SECRET, step + offset);
    assert.ok(code);
    assert.equal(
      verifyTotp(RFC_SECRET, code, { now }),
      null,
      `offset ${offset}`,
    );
  }
});

test("a code already spent is refused for the rest of its life", () => {
  const step = currentStep(1700000000000);
  const now = step * 30_000;
  const code = totpAt(RFC_SECRET, step);
  assert.ok(code);

  assert.equal(verifyTotp(RFC_SECRET, code, { now }), step);
  // The caller stores the step it was given and hands it back. Without this,
  // a code read over somebody's shoulder stays good for ninety seconds.
  assert.equal(verifyTotp(RFC_SECRET, code, { now, afterStep: step }), null);
  // The step before it is dead too, so the window cannot be walked backwards.
  const previous = totpAt(RFC_SECRET, step - 1);
  assert.ok(previous);
  assert.equal(
    verifyTotp(RFC_SECRET, previous, { now, afterStep: step }),
    null,
  );
});

test("only a six-digit code is even considered", () => {
  const now = 1700000000000;
  for (const bad of ["", "12345", "1234567", "abcdef", "12 34 56"]) {
    assert.equal(
      verifyTotp(RFC_SECRET, bad, { now }),
      null,
      JSON.stringify(bad),
    );
  }
});

test("a secret that is not base32 verifies nothing", () => {
  assert.equal(verifyTotp("not a key!", "000000"), null);
  assert.equal(verifyTotp("", "000000"), null);
});

test("the otpauth URI keeps spaces out of the issuer", () => {
  const uri = otpauthUri({
    secret: "ABCD",
    account: "owner@example.com",
    issuer: "My Vitals",
  });

  assert.equal(
    uri,
    "otpauth://totp/My%20Vitals%3Aowner%40example.com?secret=ABCD&issuer=My%20Vitals&algorithm=SHA1&digits=6&period=30",
  );
  assert.ok(!uri.includes("+"));
});
