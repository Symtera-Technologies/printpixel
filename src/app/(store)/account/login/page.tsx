import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { SignInForm } from "@/components/store/member-forms";
import { FormPage } from "../job-ticket";
import { link, skeleton } from "../styles";

export const metadata: Metadata = {
  title: "Sign in",
  // A sign-in form has nothing to index, and the pages behind it hold
  // addresses.
  robots: { index: false, follow: false },
};

type Props = PageProps<"/account/login">;

/**
 * Signing in.
 *
 * An already-signed-in visitor is not bounced away -- there is no Proxy rule
 * for /account, and the admin's redirect loop (see proxy.ts) is a standing
 * reminder of what optimistic cookie checks cost. Signing in again is
 * harmless.
 *
 * The shop still sells to guests, which the copy says plainly: an account is
 * a convenience, and a checkout that looks like it needs one loses orders.
 *
 * `?next=checkout` is the one thing here read per request, and it is read
 * inside Suspense boundaries so the rest of the page stays part of the static
 * shell. See landing() in account/actions.ts for why it is a flag and not a
 * destination.
 */
export default function MemberLoginPage({ searchParams }: Props) {
  return (
    <FormPage
      title="Sign in"
      lead="Your orders, where they have got to, and what is still to pay."
      form={
        <Suspense fallback={<div className={`${skeleton} h-72`} />}>
          <Panel searchParams={searchParams} />
        </Suspense>
      }
    >
      <Suspense fallback={<Elsewhere toCheckout={false} />}>
        <ElsewhereFor searchParams={searchParams} />
      </Suspense>
      <p>
        You never needed an account to order, and you still do not. One order
        can be found with its number at{" "}
        <Link href="/order/lookup" className={link}>
          order lookup
        </Link>
        .
      </p>
    </FormPage>
  );
}

async function Panel({ searchParams }: Pick<Props, "searchParams">) {
  const toCheckout = (await searchParams).next === "checkout";

  return (
    <>
      {toCheckout ? (
        <p className="ui-msg ui-msg--ok mb-5 px-4 py-3 text-sm">
          You will come straight back to your order.
        </p>
      ) : null}
      <SignInForm next={toCheckout ? "checkout" : undefined} />
    </>
  );
}

/**
 * The link beside the form, which has to carry the flag too: somebody sent
 * here from checkout who turns out to have no account should land back at
 * checkout once they have made one, not in the portal.
 */
function Elsewhere({ toCheckout }: { toCheckout: boolean }) {
  return (
    <p className="text-base text-ink">
      No account yet?{" "}
      <Link
        href={
          toCheckout ? "/account/register?next=checkout" : "/account/register"
        }
        className={link}
      >
        Create one
      </Link>
      {toCheckout ? (
        <>
          , or{" "}
          <Link href="/checkout?as=guest" className={link}>
            carry on as a guest
          </Link>
        </>
      ) : null}
      .
    </p>
  );
}

async function ElsewhereFor({ searchParams }: Pick<Props, "searchParams">) {
  return <Elsewhere toCheckout={(await searchParams).next === "checkout"} />;
}
