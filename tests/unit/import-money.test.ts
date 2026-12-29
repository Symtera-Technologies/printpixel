import test from "node:test";
import assert from "node:assert/strict";
import { parseImportMinor } from "../../src/lib/import/money.ts";

/**
 * The importer reads money out of a file a stranger's shop produced, so the
 * question is not "can we read this number" but "could we read it WRONGLY".
 *
 * `parseMinor` treats a comma as a thousands separator, which is right for a
 * human typing "1,299.00" into the admin. Fed a European file it turns
 * "1299,00" into 129900 -- a hundred times the price, published to real
 * customers. Anything ambiguous has to fail its row instead.
 */

test("a plain decimal is read as minor units", () => {
  assert.equal(parseImportMinor("1299.00"), 129900);
  assert.equal(parseImportMinor("0"), 0);
  assert.equal(parseImportMinor("4.5"), 450);
});

test("a comma that is unambiguously a thousands separator is accepted", () => {
  assert.equal(parseImportMinor("1,299.00"), 129900);
  assert.equal(parseImportMinor("1,299"), 129900);
  assert.equal(parseImportMinor("1,299,000.50"), 129900050);
});

test("a comma decimal separator is refused rather than guessed", () => {
  // The hundred-times bug: "1299,00" must never become 129900.
  assert.equal(parseImportMinor("1299,00"), null);
  assert.equal(parseImportMinor("12,99"), null);
  assert.equal(parseImportMinor("5,5"), null);
  assert.equal(parseImportMinor("1 299,00"), null);
});

test("a European thousands separator is refused, as it always was", () => {
  assert.equal(parseImportMinor("1.299,00"), null);
  assert.equal(parseImportMinor("1.299"), null);
});

test("blank and nonsense are refused", () => {
  assert.equal(parseImportMinor(""), null);
  assert.equal(parseImportMinor("   "), null);
  assert.equal(parseImportMinor("free"), null);
  assert.equal(parseImportMinor("-5.00"), null);
  assert.equal(parseImportMinor("1.2.3"), null);
});

test("surrounding whitespace is not a reason to fail a row", () => {
  assert.equal(parseImportMinor("  1299.00  "), 129900);
});
