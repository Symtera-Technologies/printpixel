/**
 * CSV reading and writing.
 *
 * Writing is for the exports the admin downloads and opens in a spreadsheet;
 * reading is for the WooCommerce files the importer is handed.
 *
 * Deliberately not a library, in both directions: writing is RFC 4180 quoting
 * plus one security rule that most CSV libraries leave to the caller, and
 * reading is a state machine over the same grammar plus two WooCommerce
 * conventions. A dependency here would be larger than the code it replaced and
 * would still leave the formula rule and the Woo escaping to us.
 */

/**
 * Characters that make Excel, LibreOffice and Google Sheets treat a cell as a
 * formula rather than text. A customer who sets their name to
 * `=HYPERLINK("http://evil","Click")` has written a working phishing link into
 * every spreadsheet the shop opens -- the file is harmless until the moment it
 * is the shop's own staff opening it, which is exactly what an export is for.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One field, quoted.
 *
 * Everything is quoted rather than only what needs it: it costs a few bytes
 * and removes a whole class of "the address had a comma in it" bug. Quotes
 * inside are doubled, which is how RFC 4180 escapes them.
 *
 * A field that would start a formula is prefixed with an apostrophe, which
 * spreadsheets read as "the rest of this is text". That does show up in a
 * phone number typed as `+1 555 0133`, and the alternative is a spreadsheet
 * that evaluates whatever a stranger typed into a checkout form.
 */
export function csvField(value: unknown): string {
  if (value === null || value === undefined) return '""';

  let text = String(value);
  // Line breaks survive inside quotes, but a lone CR confuses some readers.
  text = text.replace(/\r\n?/g, "\n");
  if (FORMULA_START.test(text)) text = `'${text}`;

  return `"${text.replace(/"/g, '""')}"`;
}

/**
 * A whole file: a header row followed by the data rows, CRLF separated.
 *
 * CRLF because that is what RFC 4180 says and what Excel on Windows expects;
 * every other reader accepts it.
 */
export function toCsv(
  headers: string[],
  rows: readonly unknown[][],
): string {
  const lines = [headers, ...rows].map((row) => row.map(csvField).join(","));
  // The trailing CRLF keeps the last row from being a special case for
  // whatever reads it back.
  return `${lines.join("\r\n")}\r\n`;
}

/**
 * A BOM in front of the content.
 *
 * Excel on Windows reads a BOM-less UTF-8 CSV as the system codepage, which
 * turns a customer's name or a currency symbol into mojibake. Every other
 * reader skips the BOM.
 */
export function withBom(csv: string): string {
  return `﻿${csv}`;
}

// ---------------------------------------------------------------- reading

/**
 * One file in, rows of fields out.
 *
 * A character-by-character state machine rather than a split, because every
 * interesting field in a WooCommerce export is quoted and may contain the
 * delimiter, a newline, or both -- a product description routinely contains
 * all three.
 *
 * Tolerances, all of which real exports need:
 *  - a leading UTF-8 BOM, because a file that has been opened and re-saved in
 *    Excel has one, and a header read as `﻿ID` matches nothing;
 *  - CRLF, LF, or both in the same file;
 *  - a trailing newline, which must not produce a final empty row.
 */
export function parseCsv(text: string): string[][] {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let index = 0;

  const endField = (): void => {
    row.push(field);
    field = "";
  };
  const endRow = (): void => {
    endField();
    rows.push(row);
    row = [];
  };

  while (index < input.length) {
    const char = input[index];

    if (inQuotes) {
      if (char === '"') {
        // A doubled quote inside a quoted field is one literal quote.
        if (input[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      field += char;
      index += 1;
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      index += 1;
      continue;
    }
    if (char === ",") {
      endField();
      index += 1;
      continue;
    }
    if (char === "\r") {
      endRow();
      index += input[index + 1] === "\n" ? 2 : 1;
      continue;
    }
    if (char === "\n") {
      endRow();
      index += 1;
      continue;
    }

    field += char;
    index += 1;
  }

  // A file ending without a newline still owes us its last row; one ending
  // with a newline must not gain an empty one.
  if (field !== "" || row.length > 0) endRow();

  return rows;
}

/**
 * A WooCommerce multi-value cell -- `Categories`, `Tags`, `Images` -- split
 * into its values.
 *
 * Woo separates with commas and escapes a comma that belongs to a value with a
 * backslash, so `Places\, People, Cities` is two categories and not three.
 * Blank values are dropped: a trailing comma is common and means nothing.
 */
export function splitWooList(value: string): string[] {
  const parts: string[] = [];
  let current = "";

  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];

    if (char === "\\" && value[index + 1] === ",") {
      current += ",";
      index += 1;
      continue;
    }
    if (char === ",") {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current.trim());

  return parts.filter((part) => part.length > 0);
}

/**
 * The deepest level of a WooCommerce category path.
 *
 * Woo writes hierarchy as `Home goods > Audio`; this store's categories are a
 * flat list, so the leaf is the one that carries the meaning. Flattening is
 * reported to the admin rather than done silently -- see the importer.
 */
export function wooLeafCategory(value: string): string {
  const levels = value.split(">");
  return levels[levels.length - 1].trim();
}
