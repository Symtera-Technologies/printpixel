import Link from "next/link";
import { getCartCount } from "@/lib/cart";

function CartLink({ count, label }: { count: number; label: string }) {
  return (
    <Link href="/cart" className="icon-btn" aria-label={label}>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        aria-hidden="true"
      >
        <path d="M5 8h14l-1 12H6L5 8Z" />
        <path d="M9 8V6a3 3 0 0 1 6 0v2" />
      </svg>
      {count > 0 ? (
        <span className="count" aria-hidden="true">
          {count}
        </span>
      ) : null}
    </Link>
  );
}

/**
 * The header's cart link before the count arrives.
 *
 * It is a real link to a real page, so the shell is never a dead element and
 * the only thing streaming in is the number.
 */
export function CartLinkFallback() {
  return <CartLink count={0} label="Cart" />;
}

/**
 * The cart link with this visitor's item count.
 *
 * Reading the count means reading a cookie, which makes this the one
 * per-visitor thing in a shell that is otherwise fully cached. It therefore
 * renders inside a <Suspense> boundary in the layout: the rest of the header is
 * prerendered and this hole is filled per request. Moving the read above that
 * boundary would opt every storefront route out of prerendering.
 */
export async function CartBadge() {
  const count = await getCartCount();

  return (
    <CartLink
      count={count}
      label={
        count === 0
          ? "Cart, empty"
          : `Cart, ${count} ${count === 1 ? "item" : "items"}`
      }
    />
  );
}
