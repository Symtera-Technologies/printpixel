import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getSettings } from "@/lib/settings";
import { OrderLookupForm } from "@/components/store/order-lookup-form";
import { FormPage } from "@/app/(store)/account/job-ticket";
import { link } from "@/app/(store)/account/styles";

export const metadata: Metadata = {
  title: "Find your order",
  // Nothing to index, and the page it leads to holds an address.
  robots: { index: false, follow: false },
};

/**
 * Finding an order again.
 *
 * A receipt is normally held by a signed cookie, which is lost when somebody
 * clears their browser or moves to their phone. Rather than making them email
 * support, they can prove the order is theirs here: the number plus the email
 * or phone that is on it. That grants the same cookie the checkout wrote.
 *
 * Why both halves, and why slowly: see the receipt notes in lib/orders.ts and
 * the limiter in lib/rate-limit.ts. The short version is that a number on its
 * own leaks addresses, and an unlimited form turns the pair into something
 * worth guessing at.
 *
 * `?number=` is a convenience for the link on the receipt page; it fills the
 * field in and nothing more.
 */
export default function OrderLookupPage({
  searchParams,
}: PageProps<"/order/lookup">) {
  return (
    <FormPage
      title="Find your order"
      lead="Your receipt stays in the browser you ordered from. If that browser has moved on, the order number and the email or phone on the order will bring it back."
      form={
        // searchParams is request data, so it reads inside a boundary. The
        // fallback is the same form without the prefill.
        <Suspense fallback={<OrderLookupForm />}>
          <PrefilledForm searchParams={searchParams} />
        </Suspense>
      }
    >
      <p>
        Have an account? Every order you placed while signed in is under{" "}
        <Link href="/account/orders" className={link}>
          your orders
        </Link>
        .
      </p>
      <Suspense fallback={null}>
        <SupportLine />
      </Suspense>
    </FormPage>
  );
}

async function PrefilledForm({
  searchParams,
}: {
  searchParams: PageProps<"/order/lookup">["searchParams"];
}) {
  const raw = (await searchParams)["number"];
  const number = Array.isArray(raw) ? raw[0] : raw;
  return <OrderLookupForm defaultNumber={(number ?? "").slice(0, 32)} />;
}

async function SupportLine() {
  const settings = await getSettings();
  if (!settings.supportEmail) return null;

  return (
    <p>
      Still stuck? Email{" "}
      <a href={`mailto:${settings.supportEmail}`} className={link}>
        {settings.supportEmail}
      </a>{" "}
      and we will look it up.
    </p>
  );
}
