import { ARTWORK_FORMATS, printLabel } from "./artwork-rules";

/**
 * A print job in words, and what its file is called on the way to the press.
 *
 * No "server-only" and nothing that touches the database: the order export,
 * the download route and the unit tests all run these same functions.
 */

export type JobPrint = { sideLabel: string; placement: string };

/**
 * One order line's customisation as one run of text:
 * "Front, left chest + Full back. Note: gold ink only".
 *
 * Each print is named by printLabel(), the words the shopper read in the cart
 * and on the receipt, so a customer on the phone and the person holding the
 * spreadsheet are describing the same job. Empty for a line with nothing to
 * print and nothing said. The note's line breaks are folded, because this
 * lands in a spreadsheet cell.
 */
export function jobSummary(
  prints: readonly JobPrint[],
  notes: string | null,
): string {
  const where = prints.map(printLabel).join(" + ");
  const note = (notes ?? "").replace(/\s+/g, " ").trim();

  return [where, note ? `Note: ${note}` : ""].filter(Boolean).join(". ");
}

/** The stored type as a response header: only what the decoder vouched for. */
export function artworkContentType(mime: string): string {
  return Object.values(ARTWORK_FORMATS).some((format) => format.mime === mime)
    ? mime
    : "application/octet-stream";
}

/**
 * The name a downloaded original is saved under:
 * "ORD-260112-K3F9_Front_Left-chest_club-logo.png".
 *
 * It says which job the file belongs to, because a folder of downloads called
 * logo.png (3) is how the wrong artwork gets printed. The uploader chose
 * `originalName`, so only letters and digits of it survive, its extension is
 * dropped, and the one added comes from the type recorded when the file was
 * stored -- never from the name. "logo.png.exe" cannot come back out as an
 * .exe, and nothing in the result can break out of a Content-Disposition
 * header or be read as a path.
 */
export function artworkFileName(job: {
  orderNumber: string;
  sideLabel: string;
  placement: string;
  originalName: string;
  mime: string;
}): string {
  const safe = (text: string) =>
    text
      .normalize("NFKD")
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60);

  const extension =
    Object.values(ARTWORK_FORMATS).find((format) => format.mime === job.mime)
      ?.extension ?? "bin";

  const parts = [
    job.orderNumber,
    job.sideLabel,
    job.placement,
    job.originalName.replace(/\.[^.]*$/, ""),
  ]
    .map(safe)
    .filter(Boolean);

  return `${parts.join("_") || "artwork"}.${extension}`;
}
