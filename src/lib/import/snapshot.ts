import "server-only";
import { readImportFile } from "../import-storage";
import type { ParsedUnit } from "./types";

/**
 * The file a connected import fills as it fetches, and reads back on every
 * chunk afterwards.
 *
 * Its own module so that batches.ts can read a snapshot without importing the
 * fetcher that writes one -- which would be a cycle, since the fetcher needs
 * batches.ts for ImportError and the progress shape.
 */

export const REST_SOURCE = "rest-woocommerce";

/** The snapshot's lines, parsed. Dates come back as strings and are revived. */
export async function readSnapshot(
  storagePath: string,
  kind: string,
): Promise<ParsedUnit<unknown>[]> {
  const text = await readImportFile(storagePath);

  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line, index) => {
      let unit: ParsedUnit<Record<string, unknown>>;
      try {
        unit = JSON.parse(line) as ParsedUnit<Record<string, unknown>>;
      } catch {
        return {
          rowNumber: index + 1,
          sourceRef: `line-${index + 1}`,
          data: null,
          error: "This item could not be read back from the saved copy of the shop.",
        };
      }

      // JSON has no date, so placedAt arrives as the string it was written
      // as. Left alone it would reach the order writer as a string and land
      // in the database as an invalid date -- or as today.
      if (kind === "orders" && unit.data && typeof unit.data.placedAt === "string") {
        unit.data.placedAt = new Date(unit.data.placedAt);
      }
      return unit;
    });
}

/** How many units the snapshot already holds. */
export async function snapshotCount(storagePath: string): Promise<number> {
  const text = await readImportFile(storagePath);
  return text.split("\n").filter((line) => line.trim() !== "").length;
}

