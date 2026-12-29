import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { RegisterForm } from "@/components/store/member-forms";
import { FormPage } from "../job-ticket";
import { link, skeleton } from "../styles";

export const metadata: Metadata = {
  title: "Create an account",
  robots: { index: false, follow: false },
};

type Props = PageProps<"/account/register">;

/**
 * Signing up.
 *
 * Three fields, because three is all an account needs to be useful: a name to
 * greet, an address to sign in with, and a password. The delivery address is
 * asked for later, or simply filled in by the first order.
 *
 * Nothing is verified by email -- this shop has no verification flow -- which
 * is exactly why no order is ever attached to an account by matching the
 * address on it. The note beside the form says what does happen instead, and
 * lib/members.ts explains why at length.
 *
 * Like the sign-in page, `?next=checkout` is read inside Suspense boundaries
 * so everything around it stays part of the static shell.
 */
export default function MemberRegisterPage({ searchParams }: Props) {
  return (
    <FormPage
      title="Create an account"
      lead="So your orders stay in one place, on any device."
      form={
        <Suspense fallback={<div className={`${skeleton} h-96`} />}>
          <Panel searchParams={searchParams} />
        </Suspense>
      }
    >
      <Suspense fallback={<Elsewhere toCheckout={false} />}>
        <ElsewhereFor searchParams={searchParams} />
      </Suspense>
      <p>
        Orders you placed in this browser are added to the account
        automatically. Anything ordered elsewhere can be added with its order
        number once you are in.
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
      <RegisterForm next={toCheckout ? "checkout" : undefined} />
    </>
  );
}

function Elsewhere({ toCheckout }: { toCheckout: boolean }) {
  return (
    <p className="text-base text-ink">
      Already have one?{" "}
      <Link
        href={toCheckout ? "/account/login?next=checkout" : "/account/login"}
        className={link}
      >
        Sign in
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
