import Link from "next/link";
import { clsx } from "clsx";
import type { ProductDetail, VariantDetail } from "@/lib/catalog";
import { variantFor } from "./customizer/logic";

/**
 * Variant selection with no client JavaScript: each option value is a link to
 * the same product with `?v=<variantId>`, so a selection is a real URL that can
 * be shared, bookmarked and crawled, and the page keeps working with scripts
 * off. The alternative -- client state -- would make the selected variant
 * invisible to the server that has to price it.
 */

/** Resolves `?v=` to a variant, falling back to the first sellable one. */
export function resolveVariant(
  product: ProductDetail,
  requested: string | undefined,
): VariantDetail | null {
  if (product.variants.length === 0) return null;

  const asked = requested
    ? product.variants.find((variant) => variant.id === requested)
    : undefined;
  if (asked) return asked;

  // Default to something the shopper can actually buy, so a part-sold-out
  // product does not open on a dead option.
  return (
    product.variants.find((variant) => variant.stock > 0) ??
    product.variants[0] ??
    null
  );
}

export function VariantPicker({
  product,
  selected,
}: {
  product: ProductDetail;
  selected: VariantDetail;
}) {
  // A product with no option axes has a single "Default" variant; there is
  // nothing to pick.
  if (product.options.length === 0) return null;

  const optionIds = product.options.map((option) => option.id);
  const chip = "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 px-3.5 font-medium";

  return (
    <div className="space-y-6">
      {product.options.map((option) => (
        <fieldset key={option.id} className="space-y-3">
          <legend className="font-bold text-ink">{option.name}</legend>
          <ul className="flex flex-wrap gap-2">
            {option.values.map((value) => {
              // Null when the combination was never made, which is how a
              // size/colour pairing that does not exist ends up rendered as
              // unavailable rather than as a dead link.
              const target = variantFor(
                product.variants,
                optionIds,
                selected.selection,
                option.id,
                value.id,
              );
              const isSelected = selected.selection[option.id] === value.id;
              // Made to order has no stock to be out of.
              const soldOut =
                target !== null && product.trackInventory && target.stock <= 0;

              if (!target) {
                return (
                  <li key={value.id}>
                    <span
                      aria-disabled="true"
                      title={`${option.name} ${value.value} is not available`}
                      className={clsx(
                        chip,
                        "cursor-not-allowed text-ink-faint line-through inset-ring-1 inset-ring-border-subtle",
                      )}
                    >
                      {value.value}
                    </span>
                  </li>
                );
              }

              return (
                <li key={value.id}>
                  <Link
                    href={`/products/${product.slug}?v=${target.id}`}
                    scroll={false}
                    aria-current={isSelected ? "true" : undefined}
                    className={clsx(
                      chip,
                      isSelected
                        ? "bg-paper text-black"
                        : "text-ink inset-ring-2 inset-ring-border-subtle hover:inset-ring-ink",
                    )}
                  >
                    {value.value}
                    {soldOut ? (
                      <span className="text-sm font-normal">(sold out)</span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </fieldset>
      ))}
    </div>
  );
}
