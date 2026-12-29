/**
 * What an artwork upload and a set of print choices must satisfy.
 *
 * No imports and no "server-only", on purpose: the customiser is a client
 * component and reads the same numbers the server enforces, and the unit tests
 * run the very function the cart runs. Nothing here is the enforcement --
 * lib/artwork.ts and lib/cart.ts are -- so a browser that ignores these gets a
 * refusal rather than a file on disk.
 */

/** Two files at this size still fit in one Server Action body (32 MB). */
export const ARTWORK_MAX_BYTES = 15 * 1024 * 1024;

/** For `<input accept>`. A hint to the file picker, never a check. */
export const ARTWORK_ACCEPT = "image/png,image/jpeg,image/webp";

/** The longest note one line may carry to the print room. */
export const JOB_NOTES_MAX = 1000;

/**
 * The formats the press takes, keyed by what the DECODER says the bytes are.
 * The claimed MIME type and the file extension are the uploader's opinion and
 * take no part: a renamed SVG decodes as "svg" and finds nothing here.
 */
export const ARTWORK_FORMATS: Record<string, { mime: string; extension: string }> = {
  png: { mime: "image/png", extension: "png" },
  jpeg: { mime: "image/jpeg", extension: "jpg" },
  webp: { mime: "image/webp", extension: "webp" },
};

/** One of a product's print areas, as far as choosing between them goes. */
export type PrintAreaRef = { id: string; side: string; sideLabel: string };

/** What the form sent for one side: how many files, and the area it named. */
export type PrintPick = { side: string; areaId: string; files: number };

export type PrintChoice =
  | { ok: true; prints: { side: string; areaId: string }[] }
  | { ok: false; message: string; field: string };

/**
 * Turns what the add-to-cart form sent into the prints a line will carry, or
 * says why it cannot.
 *
 * `areas` are the product's own print areas, so an area id lifted from another
 * product, or one that belongs to the other side, finds nothing. A product
 * with no areas is sold as it is and takes no artwork at all.
 *
 * The rules: at most one print per side, each on an area of that side, and a
 * customisable product needs at least one. A side with a single area does not
 * have to name it.
 */
export function choosePrints(
  areas: readonly PrintAreaRef[],
  picks: readonly PrintPick[],
): PrintChoice {
  const prints: { side: string; areaId: string }[] = [];

  for (const pick of picks) {
    if (pick.files === 0) continue;

    const field = `art.${pick.side}`;
    const offered = areas.filter((area) => area.side === pick.side);
    if (offered.length === 0) {
      return {
        ok: false,
        field,
        message:
          areas.length === 0
            ? "This product is sold as it is and takes no artwork."
            : "This product cannot be printed there. Reload the page and choose again.",
      };
    }

    const label = offered[0].sideLabel;
    if (pick.files > 1 || prints.some((print) => print.side === pick.side)) {
      return {
        ok: false,
        field,
        message: `${label}: one artwork file per side. Combine them into one image, or use the other side.`,
      };
    }

    const area =
      pick.areaId === "" && offered.length === 1
        ? offered[0]
        : offered.find((candidate) => candidate.id === pick.areaId);
    if (!area) {
      return {
        ok: false,
        field: `area.${pick.side}`,
        message:
          pick.areaId === ""
            ? `${label}: choose where the artwork goes.`
            : `${label}: that print position is no longer offered. Reload the page and choose again.`,
      };
    }

    prints.push({ side: pick.side, areaId: area.id });
  }

  if (areas.length > 0 && prints.length === 0) {
    return {
      ok: false,
      field: `art.${areas[0].side}`,
      message: "Upload your artwork first: this product is printed to order.",
    };
  }

  return { ok: true, prints };
}

/**
 * One print in the shopper's words: "Front, centre chest".
 *
 * Said the same way in the cart, at checkout, on the receipt and in the
 * emails, so the job reads the same wherever it is checked. A placement that
 * already names its side ("Full back", "Centre of lid") is not said twice,
 * and a product with one print position calls its only side "Print" or
 * "Print side", which tells the shopper nothing the placement does not.
 */
export function printLabel(print: {
  sideLabel: string;
  placement: string;
}): string {
  const side = print.sideLabel.trim();
  const placement = print.placement.trim();
  return /^print\b/i.test(side) ||
    placement.toLowerCase().includes(side.toLowerCase())
    ? placement
    : `${side}, ${placement.charAt(0).toLowerCase()}${placement.slice(1)}`;
}
