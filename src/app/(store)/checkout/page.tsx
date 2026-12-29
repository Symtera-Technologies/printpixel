import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getCart, shippingMinorFor, type CartView } from "@/lib/cart";
import { getCurrentMember, getMemberProfile } from "@/lib/members";
import { orderLimitMessage } from "@/lib/limits";
import { quoteFor } from "@/lib/orders";
import { getSettings, type StoreSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import { CheckoutForm } from "@/components/store/checkout-form";
import { JobProofs, JobSpec, linkClass, skeletonClass } from "../cart/job";

export const metadata: Metadata = {
  title: "Checkout",
  robots: { index: false, follow: false },
};

type Props = PageProps<"/checkout">;

/**
 * Checkout.
 *
 * Payment is cash on delivery, so this is one screen: delivery details, a
 * summary of what is being bought, and a button. There is no payment step to
 * fail, which is why the order is created as PENDING/UNPAID and the courier
 * settles it.
 *
 * The form carries the quote the shopper is looking at -- the line prices, the
 * shipping and the total. It is a confirmation, not an input: placeOrder()
 * re-derives every one of those numbers from the cart cookie and the database
 * and refuses the order if they disagree. So a tampered total cannot lower a
 * price, and a price that changed while the form was open cannot be charged
 * without the shopper seeing the new one first.
 *
 * The summary shows each job again -- the drawing, where the artwork goes, the
 * note -- because this is the last screen before it goes to the print room,
 * and "2 x T-shirt" is not what they are about to agree to.
 *
 * A signed-out shopper is asked first whether they want an account or not.
 * See ChooseHow() below for why that question is a link rather than a cookie,
 * and why "guest" is the loud half of it.
 */
export default function CheckoutPage({ searchParams }: Props) {
  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <h1 className="reg text-5xl sm:text-6xl">Checkout</h1>
        <Link
          href="/cart"
          className={`inline-flex min-h-11 items-center ${linkClass}`}
        >
          Back to cart
        </Link>
      </div>
      <Suspense fallback={<CheckoutSkeleton />}>
        <CheckoutBody searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const layout =
  "grid items-start gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_24rem]";

function CheckoutSkeleton() {
  return (
    <div className={layout}>
      <div className={`h-96 ${skeletonClass}`} />
      <div className={`h-72 ${skeletonClass}`} />
    </div>
  );
}

async function CheckoutBody({ searchParams }: Pick<Props, "searchParams">) {
  const [raw, cart, settings, member] = await Promise.all([
    searchParams,
    getCart(),
    getSettings(),
    getCurrentMember(),
  ]);

  if (cart.lines.length === 0) {
    return (
      <Panel
        title="There is nothing to check out"
        body="Your cart is empty. Choose a product and upload your artwork first."
        href="/products"
        cta="Browse products"
      />
    );
  }

  // Stock can fall between the cart and here, and the order must not be placed
  // for something that cannot ship. The cart page is where it gets fixed.
  if (cart.hasIssues) {
    return (
      <Panel
        title="Something in your cart needs a change"
        body="One or more lines cannot be ordered as they are. The cart says which, and what to do about each."
        href="/cart"
        cta="Go to the cart"
      />
    );
  }

  const shippingMinor = shippingMinorFor(cart.subtotalMinor, settings);

  // Re-run the order limits against the real total rather than the cart page's
  // subtotal, so shipping cannot push an order past a cash-on-delivery cap
  // without anybody noticing.
  const overLimit = orderLimitMessage(
    { totalQty: cart.totalQty, totalMinor: cart.subtotalMinor + shippingMinor },
    cart.limits,
  );
  if (overLimit) {
    return (
      <Panel
        title="This order is over the limit"
        body={overLimit}
        href="/cart"
        cta="Go to the cart"
      />
    );
  }

  /*
   * Guest or account, asked once.
   *
   * A member is never asked -- they have already answered -- and neither is
   * anyone who has answered "guest", which is what `?as=guest` records.
   */
  if (!member && raw.as !== "guest") {
    return (
      <div className={layout}>
        <ChooseHow />
        <Summary cart={cart} settings={settings} />
      </div>
    );
  }

  /*
   * How many past orders joined the account on the way in, when signing in
   * was something this page sent them off to do. Announced for the same
   * reason the portal announces it: a shop that quietly works out which old
   * orders are yours should say so out loud.
   */
  const attached = Number(
    typeof raw.attached === "string" ? raw.attached : "0",
  );

  /*
   * A signed-in member's saved details, or nothing.
   *
   * Prefilled rather than imposed: every field stays editable, because the
   * address on an order is where that parcel goes, not a statement about the
   * account. Saving a different one here does not change the account either
   * -- that is what /account/profile is for. A guest sees an empty form, as
   * they always have.
   */
  const defaults = member ? await getMemberProfile(member.id) : null;

  return (
    <div className={layout}>
      <div className="min-w-0 space-y-8">
        {member ? (
          <p className="border-l-4 border-cyan bg-surface px-4 py-3 text-ink-soft">
            Signed in as <span className="text-ink">{member.email}</span>. This
            order will show up in{" "}
            <Link href="/account/orders" className={linkClass}>
              your account
            </Link>
            {attached > 0
              ? `, along with ${attached === 1 ? "an order" : `${attached} orders`} you placed before signing up`
              : ""}
            .
          </p>
        ) : (
          <p className="border-l-4 border-cyan bg-surface px-4 py-3 text-ink-soft">
            Ordering as a guest. You will get an order number to follow it
            with, and you can{" "}
            <Link href="/account/login?next=checkout" className={linkClass}>
              sign in instead
            </Link>{" "}
            if you would rather.
          </p>
        )}

        <CheckoutForm
          defaultCountry={settings.country}
          defaults={
            defaults
              ? {
                  customerName: defaults.name,
                  email: defaults.email,
                  phone: defaults.phone,
                  address1: defaults.address1,
                  address2: defaults.address2,
                  city: defaults.city,
                  state: defaults.state,
                  postalCode: defaults.postalCode,
                  country: defaults.country,
                }
              : {}
          }
          quote={quoteFor(cart, shippingMinor)}
          totalLabel={formatMoney(
            cart.subtotalMinor + shippingMinor,
            settings.currency,
            settings.locale,
          )}
        />
      </div>
      <Summary cart={cart} settings={settings} />
    </div>
  );
}

/**
 * Guest, or account?
 *
 * Three things decide the shape of this.
 *
 * It is a link, not a form and not a cookie. `?as=guest` is a URL the browser
 * can go back to, bookmark, reload and re-POST the form against without the
 * answer evaporating -- and it works with scripting off, which a toggle would
 * not. Nothing is stored for a decision that lasts one checkout.
 *
 * Guest is the loud half. The shop has never required an account and must not
 * start looking like it does at the one screen where that costs an order, so
 * the guest button is the filled one and the account sits beside it as an
 * offer rather than a gate.
 *
 * And signing in comes back here. `next=checkout` is a flag, not a URL --
 * the actions accept that single word and nothing else -- so there is no
 * destination in the query string for anybody to point somewhere else.
 */
function ChooseHow() {
  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <h2 className="text-3xl sm:text-4xl">How would you like to order?</h2>
        <p className="max-w-xl text-ink-soft">
          An account is a convenience, never a requirement. Either way you pay
          the courier in cash when the parcel arrives.
        </p>
      </div>

      <div className="grid gap-px border border-border-subtle bg-border-subtle sm:grid-cols-2">
        <section className="flex flex-col gap-3 bg-background p-6">
          <h3 className="text-2xl">As a guest</h3>
          <p className="flex-1 text-ink-soft">
            No password, nothing to remember. You get an order number and a
            link that follows the parcel.
          </p>
          <Link href="/checkout?as=guest" className="btn mt-3 mb-2 self-start">
            Continue as guest
          </Link>
        </section>

        <section className="flex flex-col gap-3 bg-background p-6">
          <h3 className="text-2xl">With an account</h3>
          <p className="flex-1 text-ink-soft">
            Your address fills itself in, and this order joins the others in
            one place with what is still to pay.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">
            <Link href="/account/login?next=checkout" className="btn btn--ghost">
              Sign in
            </Link>
            <Link
              href="/account/register?next=checkout"
              className={`inline-flex min-h-11 items-center ${linkClass}`}
            >
              Create an account
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}

function Panel({
  title,
  body,
  href,
  cta,
}: {
  title: string;
  body: string;
  href: string;
  cta: string;
}) {
  return (
    <div className="max-w-xl space-y-4">
      <h2 className="text-3xl">{title}</h2>
      <p className="text-lg text-ink-soft">{body}</p>
      <Link href={href} className="btn mt-2">
        {cta}
      </Link>
    </div>
  );
}

/** What is being bought, priced live, exactly as the order will record it. */
function Summary({
  cart,
  settings,
}: {
  cart: CartView;
  settings: StoreSettings;
}) {
  const { currency, locale } = settings;
  const shipping = shippingMinorFor(cart.subtotalMinor, settings);

  return (
    <aside className="bar-cmyk space-y-5 bg-surface p-6 lg:sticky lg:top-24">
      <h2 className="text-3xl">Your order</h2>

      <ul className="divide-y divide-border-subtle border-y border-border-subtle">
        {cart.lines.map((line) => (
          <li key={line.id} className="space-y-3 py-4">
            <div className="flex gap-3">
              <span className="flex shrink-0 gap-2">
                <JobProofs job={line} size="size-16" />
              </span>
              <p className="min-w-0 flex-1">
                <span className="block font-semibold text-ink">
                  {line.productName}
                </span>
                <span className="block text-sm text-ink-soft">
                  {line.qty} at{" "}
                  {formatMoney(line.unitPriceMinor, currency, locale)} each
                </span>
              </p>
              <p className="shrink-0 font-semibold text-ink">
                {formatMoney(line.lineTotalMinor, currency, locale)}
              </p>
            </div>
            <JobSpec
              job={line}
              options={line.hasOptions ? line.variantLabel : null}
            />
          </li>
        ))}
      </ul>

      <dl className="space-y-2">
        <div className="flex justify-between gap-4">
          <dt className="text-ink-soft">Subtotal</dt>
          <dd>{formatMoney(cart.subtotalMinor, currency, locale)}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-ink-soft">Shipping</dt>
          <dd>
            {shipping === 0 ? "Free" : formatMoney(shipping, currency, locale)}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 border-t border-border-subtle pt-3">
          <dt className="font-semibold">Pay on delivery</dt>
          <dd className="font-display text-3xl">
            {formatMoney(cart.subtotalMinor + shipping, currency, locale)}
          </dd>
        </div>
      </dl>

      <p className="text-sm text-ink-soft">{settings.codNote}</p>
    </aside>
  );
}
