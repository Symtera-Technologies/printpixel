import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getCart, shippingMinorFor, type CartLine, type CartView } from "@/lib/cart";
import { getSettings, type StoreSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import { CartQuantityForm } from "@/components/store/cart-quantity";
import { clearCartAction, removeFromCartAction } from "./actions";
import { JobProofs, JobSpec, linkClass, skeletonClass } from "./job";

export const metadata: Metadata = {
  title: "Your cart",
  // A cart is one visitor's state; there is nothing here for a search engine.
  robots: { index: false, follow: true },
};

/**
 * The cart.
 *
 * The whole body reads a cookie, so it sits inside <Suspense> and the shell
 * around it still prerenders. Quantities are reconciled against live stock on
 * every render rather than at checkout only: a line whose stock fell is shown
 * as such here, where there is time to do something about it, instead of
 * failing at the last step.
 *
 * Each line is a job sheet: the product drawn with the shopper's artwork where
 * it will be printed, and under it what the print room will be told. This is
 * the first of three places the job is shown before it goes to press (then
 * checkout, then the receipt), and all three draw it with the same component.
 */
export default function CartPage() {
  return (
    <div className="space-y-10">
      <h1 className="reg text-5xl sm:text-6xl">Your cart</h1>
      <Suspense fallback={<CartSkeleton />}>
        <CartBody />
      </Suspense>
    </div>
  );
}

const layout = "grid items-start gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_22rem]";

function CartSkeleton() {
  return (
    <div className={layout}>
      <ul className="space-y-10">
        {[0, 1].map((row) => (
          <li key={row} className={`h-56 ${skeletonClass}`} />
        ))}
      </ul>
      <div className={`h-72 ${skeletonClass}`} />
    </div>
  );
}

async function CartBody() {
  const [cart, settings] = await Promise.all([getCart(), getSettings()]);

  if (cart.lines.length === 0) {
    return (
      <div className="max-w-xl space-y-6">
        <p className="text-lg text-ink-soft">
          Nothing to print yet. Choose a product, upload your artwork, and the
          job waits here until you are ready to order.
        </p>
        <Link href="/products" className="btn">
          Browse products
        </Link>
      </div>
    );
  }

  return (
    <div className={layout}>
      <div className="space-y-8">
        {cart.hasIssues ? (
          <Notice>
            Some lines need a change before you can check out. Each one says
            what to do.
          </Notice>
        ) : null}

        {cart.limitMessage ? <Notice>{cart.limitMessage}</Notice> : null}

        {/* A wide gap between sheets: each one's crop marks sit just outside
            it, and two sets must not run into each other. */}
        <ul className="space-y-10">
          {cart.lines.map((line) => (
            <CartRow
              key={line.id}
              line={line}
              currency={settings.currency}
              locale={settings.locale}
            />
          ))}
        </ul>

        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <Link
            href="/products"
            className={`inline-flex min-h-11 items-center ${linkClass}`}
          >
            Add another product
          </Link>
          <form action={clearCartAction}>
            <button
              type="submit"
              className="min-h-11 cursor-pointer text-sm text-ink-soft underline decoration-border-subtle underline-offset-4 transition-colors hover:text-ink"
            >
              Empty the cart
            </button>
          </form>
        </div>
      </div>

      <Totals cart={cart} settings={settings} />
    </div>
  );
}

/** Something about the cart as a whole that stops checkout. */
function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p
      role="status"
      className="border-l-4 border-yellow bg-surface px-4 py-3 text-ink"
    >
      {children}
    </p>
  );
}

function CartRow({
  line,
  currency,
  locale,
}: {
  line: CartLine;
  currency: string;
  locale: string;
}) {
  const unavailable = line.status === "gone" || line.status === "sold-out";
  const productHref = `/products/${line.productSlug}`;
  const name = line.hasOptions
    ? `${line.productName}, ${line.variantLabel}`
    : line.productName;

  return (
    <li className="crop border border-border-subtle p-5 sm:p-6">
      <div className="grid gap-x-8 gap-y-5 md:grid-cols-[auto_minmax(0,1fr)]">
        {/* The pictures lead back to the product. The name beside them is the
            same link with words in it, so this one stays out of the tab order
            and the accessibility tree rather than being announced twice. */}
        <Link
          href={productHref}
          tabIndex={-1}
          aria-hidden="true"
          className="flex gap-3 self-start"
        >
          <JobProofs job={line} size="size-28 sm:size-36" />
        </Link>

        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1">
            <h2 className="text-2xl sm:text-3xl">
              <Link
                href={productHref}
                className="transition-colors hover:text-accent"
              >
                {line.productName}
              </Link>
            </h2>
            <p className="text-right">
              <span className="font-display block text-2xl">
                {formatMoney(line.lineTotalMinor, currency, locale)}
              </span>
              <span className="block text-sm text-ink-soft">
                {formatMoney(line.unitPriceMinor, currency, locale)} each
              </span>
              {line.bulk ? (
                <span className="block text-sm text-ink-soft">
                  {line.bulk.percentOff}% off for{" "}
                  {line.bulk.minQty.toLocaleString(locale)} or more
                </span>
              ) : null}
            </p>
          </div>

          <JobSpec
            job={line}
            options={line.hasOptions ? line.variantLabel : null}
          />

          <LineStatus line={line} />

          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-t border-border-subtle pt-4">
            <CartQuantityForm
              itemId={line.id}
              qty={line.qty}
              min={line.minQty}
              max={line.maxQty}
              label={name}
              disabled={unavailable}
            />
            <form action={removeFromCartAction.bind(null, line.id)}>
              <button
                type="submit"
                aria-label={`Remove ${name} from your cart`}
                className="min-h-11 cursor-pointer text-sm text-ink-soft underline decoration-border-subtle underline-offset-4 transition-colors hover:text-ink mt-7"
              >
                Remove
              </button>
            </form>
          </div>
        </div>
      </div>
    </li>
  );
}

/**
 * What is wrong with a line, in the shopper's terms and with what to do.
 *
 * Magenta for a line that cannot be ordered at all and has to go; yellow for
 * one a different quantity fixes. The first words carry the meaning either
 * way, so the colour is never the only thing saying it.
 */
function LineStatus({ line }: { line: CartLine }) {
  if (line.status === "ok") return null;

  const stop = "border-l-4 border-magenta pl-3 text-sm text-ink";
  const change = "border-l-4 border-yellow pl-3 text-sm text-ink";

  if (line.status === "gone") {
    return (
      <p className={stop}>
        <strong>No longer sold.</strong> We have stopped offering this option,
        so it is not in your total. Remove it to check out.
      </p>
    );
  }

  if (line.status === "sold-out") {
    return (
      <p className={stop}>
        <strong>Sold out.</strong> It is not in your total. Remove it to check
        out, or leave it here and look again later.
      </p>
    );
  }

  if (line.status === "no-artwork") {
    return (
      <p className={stop}>
        <strong>Artwork needed.</strong> This product is printed to order, and
        the print position this line used is no longer offered. Remove the
        line, then add the job again from the product page.
      </p>
    );
  }

  if (line.status === "over-limit") {
    return (
      <p className={change}>
        <strong>Too many for one order.</strong> One order can have{" "}
        {line.maxQty} of this item. Lower the quantity to {line.maxQty} or
        fewer to check out.
      </p>
    );
  }

  if (line.status === "under-minimum") {
    return (
      <p className={change}>
        <strong>Below the minimum.</strong> This is now printed in runs of{" "}
        {line.minQty} or more, and this line has {line.qty}. Raise the quantity
        to {line.minQty} to check out.
      </p>
    );
  }

  return (
    <p className={change}>
      <strong>Only {line.sellableQty} left.</strong> You asked for {line.qty}.
      Lower the quantity to {line.sellableQty} to check out.
    </p>
  );
}

function Totals({
  cart,
  settings,
}: {
  cart: CartView;
  settings: StoreSettings;
}) {
  const { currency, locale } = settings;
  const shipping = shippingMinorFor(cart.subtotalMinor, settings);
  const total = cart.subtotalMinor + shipping;
  const toFreeShipping =
    settings.shippingFreeThresholdMinor - cart.subtotalMinor;

  return (
    <aside className="bar-cmyk space-y-5 bg-surface p-6 lg:sticky lg:top-24">
      <h2 className="text-3xl">Summary</h2>

      <dl className="space-y-2">
        <div className="flex justify-between gap-4">
          <dt className="text-ink-soft">
            Subtotal, {cart.itemCount} {cart.itemCount === 1 ? "unit" : "units"}
          </dt>
          <dd>{formatMoney(cart.subtotalMinor, currency, locale)}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-ink-soft">Shipping</dt>
          <dd>
            {shipping === 0 ? "Free" : formatMoney(shipping, currency, locale)}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 border-t border-border-subtle pt-3">
          <dt className="font-semibold">Total</dt>
          <dd className="font-display text-3xl">
            {formatMoney(total, currency, locale)}
          </dd>
        </div>
      </dl>

      {shipping > 0 && toFreeShipping > 0 ? (
        <p className="text-sm text-ink-soft">
          Add {formatMoney(toFreeShipping, currency, locale)} more and shipping
          is free.
        </p>
      ) : null}

      {/*
        Checkout is gated here, again in the checkout page and a third time
        inside placeOrder(). The link is the courtesy; the two server-side
        checks are what stop an order being placed for a basket that cannot
        ship or is over a limit.
      */}
      {cart.hasIssues || cart.limitMessage ? (
        <p className="border border-border-subtle px-4 py-3 text-center text-sm text-ink-soft">
          {cart.limitMessage
            ? "Lower a quantity to check out"
            : "Fix the marked lines to check out"}
        </p>
      ) : (
        // mb-2: the button's plates are drawn below and to the right of it.
        <Link href="/checkout" className="btn mb-2 w-[calc(100%-9px)]">
          Checkout
        </Link>
      )}

      <p className="text-sm text-ink-soft">{settings.codNote}</p>
    </aside>
  );
}
