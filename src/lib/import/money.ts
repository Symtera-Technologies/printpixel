import { parseMinor } from "../money";

/**
 * Reads money out of an imported file, refusing anything it could read wrongly.
 *
 * `parseMinor` strips commas before parsing, which is correct for the admin
 * forms it was written for: a human typing "1,299.00" means one thousand two
 * hundred and ninety-nine. Pointed at a file from somebody else's shop that
 * same rule is a hundred-times bug -- a European export writes "1299,00" for
 * 1,299 and stripping the comma makes it 129,900, which is then the price a
 * real customer is charged.
 *
 * So a comma is accepted here only where it cannot mean anything else: in
 * full thousands groups, as in "1,299.00" or "1,299,000.50". Every other
 * comma, and every other character `parseMinor` would not take, fails the row
 * with a message naming the value. Refusing a price we are unsure of costs
 * the owner one line in the report; guessing it costs them a sale at the wrong
 * price, and they find out from the customer.
 */

/** A number whose commas, if it has any, are unambiguous thousands groups. */
const UNAMBIGUOUS_THOUSANDS = /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/;

export function parseImportMinor(raw: string): number | null {
  const value = raw.trim();
  if (value === "") return null;

  if (value.includes(",") && !UNAMBIGUOUS_THOUSANDS.test(value)) return null;

  return parseMinor(value);
}
