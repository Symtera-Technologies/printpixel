/**
 * Shapes shared by every importer.
 *
 * Nothing in src/lib/import/ may import `server-only`, `../prisma`, or
 * anything that does. These modules turn somebody else's file into drafts and
 * say what is wrong with it; writing to the database is the runners' job. That
 * split is what makes this half unit-testable, and it is what lets the
 * REST API importer reuse all of it by handing in rows from a different
 * source.
 */

/** Where a row of an import got to. Mirrors ImportRow.outcome. */
export type RowOutcome =
  | "PENDING"
  /** Taken by a chunk and not yet finished -- see batches.claimRows(). */
  | "CLAIMED"
  | "CREATED"
  | "UPDATED"
  | "SKIPPED"
  | "FAILED";

/**
 * One product or one order out of a file -- NOT one line of it.
 *
 * A variable product spans a parent line plus its variation lines, and an
 * order spans as many lines as it has items. `rowNumber` is the first line of
 * that group, which is what the report shows and what a resume point means.
 */
export type ParsedUnit<T> = {
  rowNumber: number;
  sourceRef: string;
  data: T | null;
  /** Non-null means the unit is FAILED and `data` is null. */
  error: string | null;
};

export type WooVariantDraft = {
  /** Null when the file left it blank; the runner generates one. */
  sku: string | null;
  /** Option name -> the raw value as the file wrote it. */
  optionValues: Record<string, string>;
  priceMinor: number;
  compareAtMinor: number | null;
  stock: number;
  lowStockAt: number;
};

export type WooProductDraft = {
  name: string;
  shortDesc: string | null;
  description: string | null;
  published: boolean;
  isFeatured: boolean;
  /**
   * Every category the row named, each already flattened to its leaf --
   * this store's categories are a flat list -- deduped, in the order Woo
   * wrote them. The first is the product's main category here.
   */
  categoryNames: string[];
  imageUrls: string[];
  options: { name: string; values: string[] }[];
  variants: WooVariantDraft[];
};
