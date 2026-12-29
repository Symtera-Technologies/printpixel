import { ARTWORK_ACCEPT, ARTWORK_MAX_BYTES } from "@/lib/artwork-rules";

/**
 * The customiser's arithmetic, kept apart from its components so it can be
 * tested without a browser. None of it is enforcement: the cart decides again
 * on the server, from the database.
 */

export type OptionVariant = {
  id: string;
  stock: number;
  /** optionId -> optionValueId. */
  selection: Record<string, string>;
};

/**
 * The variant reached by changing one option of the current selection. Null
 * when that combination was never made, which is how a size that does not
 * come in a colour ends up disabled rather than selectable and wrong.
 */
export function variantFor<V extends OptionVariant>(
  variants: readonly V[],
  optionIds: readonly string[],
  current: Record<string, string>,
  optionId: string,
  valueId: string,
): V | null {
  const wanted = { ...current, [optionId]: valueId };
  const matches = variants.filter((variant) =>
    optionIds.every((id) => variant.selection[id] === wanted[id]),
  );
  // Prefer one that is in stock if the matrix somehow has duplicates.
  return matches.find((variant) => variant.stock > 0) ?? matches[0] ?? null;
}

/** A typed quantity, held inside what the cart will accept. */
export function clampQty(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(Math.trunc(value), max));
}

/**
 * Why a chosen file cannot be used, or null when it can. The same limits the
 * server applies, said before a 15 MB upload rather than after it.
 */
export function artworkProblem(file: { type: string; size: number }): string | null {
  if (!ARTWORK_ACCEPT.split(",").includes(file.type)) {
    return "That file is not a PNG, JPEG or WebP image. Export your artwork as one of those and choose it again.";
  }
  if (file.size > ARTWORK_MAX_BYTES) {
    const limit = ARTWORK_MAX_BYTES / (1024 * 1024);
    return `That file is ${(file.size / (1024 * 1024)).toFixed(1)} MB and the limit is ${limit} MB. Export it smaller and choose it again.`;
  }
  return null;
}

/** Below this on its long edge an image is likely to print soft. */
export const SHARP_EDGE_PX = 1000;
