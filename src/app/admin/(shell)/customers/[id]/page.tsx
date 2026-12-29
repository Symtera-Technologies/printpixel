import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { isOwner, requireAdmin } from "@/lib/auth";
import { getCustomerForAdmin } from "@/lib/customers-admin";
import { getSettings } from "@/lib/settings";
import { formatMoney } from "@/lib/money";
import { Badge, Card, EmptyState } from "@/components/ui/form";
import { PaymentBadge, StatusBadge } from "../../orders/badges";
import { AccountStateForm } from "../account-form";
import { DeleteAccountForm } from "../delete-account-form";
import { deleteUnusedCustomerAction, setCustomerActiveAction } from "../actions";

export const metadata: Metadata = { title: "Customer" };

/**
 * One member account: who they are, what they have bought, and the one
 * control there is -- whether they can sign in.
 *
 * No password reset and no "sign in as". The portal shows a customer nothing
 * about their orders that this screen does not already show an admin, so
 * there would be nothing to impersonate anybody for; and a reset button that
 * mails a password out needs a verified address, which this shop does not
 * have. Somebody locked out is helped by the shop closing the account and
 * them making another, or by a support conversation.
 */
export default function CustomerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <Link
        href="/admin/customers"
        className="text-sm text-zinc-500 hover:underline dark:text-zinc-400"
      >
        Back to customers
      </Link>

      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" />
        }
      >
        <CustomerDetail params={params} />
      </Suspense>
    </div>
  );
}

async function CustomerDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdmin();

  const { id } = await params;
  const [customer, settings, owner] = await Promise.all([
    getCustomerForAdmin(id),
    getSettings(),
    isOwner(),
  ]);

  if (!customer) notFound();

  const money = (minor: number) =>
    formatMoney(minor, settings.currency, settings.locale);

  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
            {customer.name}
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            <a
              href={`mailto:${customer.email}`}
              className="underline underline-offset-2"
            >
              {customer.email}
            </a>
            {customer.phone ? (
              <>
                {" · "}
                <a
                  href={`tel:${customer.phone}`}
                  className="underline underline-offset-2"
                >
                  {customer.phone}
                </a>
              </>
            ) : null}
          </p>
        </div>
        {customer.isActive ? (
          <Badge tone="green">Account open</Badge>
        ) : (
          <Badge tone="red">Account closed</Badge>
        )}
      </header>

      <div className="grid gap-6 md:grid-cols-3">
        <Card title="Orders">
          <p className="font-display text-4xl text-zinc-900 dark:text-zinc-50">
            {customer.orderCount}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Attached to this account
          </p>
        </Card>
        <Card title="Paid">
          <p className="font-display text-4xl text-zinc-900 dark:text-zinc-50">
            {money(customer.paidMinor)}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Collected on delivery
          </p>
        </Card>
        <Card title="Outstanding">
          <p className="font-display text-4xl text-zinc-900 dark:text-zinc-50">
            {money(customer.dueMinor)}
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Cancelled orders excluded
          </p>
        </Card>
      </div>

      <Card
        title="Saved details"
        description="What the checkout fills in for them. The address on an order is a snapshot and does not change with this."
      >
        {customer.address.length === 0 ? (
          <EmptyState>No address saved.</EmptyState>
        ) : (
          <address className="flex flex-col gap-0.5 text-sm not-italic text-zinc-600 dark:text-zinc-400">
            {customer.address.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </address>
        )}

        <dl className="mt-4 grid gap-2 border-t border-zinc-200 pt-3 text-xs text-zinc-500 sm:grid-cols-3 dark:border-zinc-800 dark:text-zinc-400">
          <div>
            <dt className="font-medium">Joined</dt>
            <dd>{customer.createdAt.toLocaleString()}</dd>
          </div>
          <div>
            <dt className="font-medium">Last signed in</dt>
            <dd>
              {customer.lastLoginAt
                ? customer.lastLoginAt.toLocaleString()
                : "Never"}
            </dd>
          </div>
          <div>
            <dt className="font-medium">Password last changed</dt>
            <dd>
              {customer.passwordChangedAt
                ? customer.passwordChangedAt.toLocaleString()
                : "Never"}
            </dd>
          </div>
        </dl>
      </Card>

      <Card title="Their orders">
        {customer.orders.length === 0 ? (
          <EmptyState>
            No orders in this account yet. Older guest orders only appear here
            once the customer adds them with the order number.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
            {customer.orders.map((order) => (
              <li
                key={order.number}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <span className="flex flex-col">
                  <Link
                    href={`/admin/orders/${order.number}`}
                    className="font-mono text-xs text-zinc-900 hover:underline dark:text-zinc-100"
                  >
                    {order.number}
                  </Link>
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">
                    {order.placedAt.toLocaleDateString()}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <StatusBadge status={order.status} />
                  <PaymentBadge payment={order.paymentStatus} />
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">
                    {money(order.totalMinor)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card
        title={customer.isActive ? "Close this account" : "Reopen this account"}
        description={
          customer.isActive
            ? "Ends every session they are holding and refuses new sign-ins. Their orders are untouched, and the shop keeps all of them."
            : "Lets them sign in again. The session they were holding when it closed is not given back."
        }
      >
        <AccountStateForm
          action={setCustomerActiveAction.bind(null, customer.id)}
          isActive={customer.isActive}
          name={customer.name}
        />
      </Card>

      {/* Only for an account that never ordered. Closing an account keeps its
          address reserved, so without this the person can never sign up again
          with their own email -- and a sign-up is one unauthenticated POST, so
          there has to be a way back. An account with orders is kept whatever
          this screen renders: the library refuses it. */}
      {customer.orderCount === 0 ? (
        <Card
          title="Delete this account"
          description="This account has never ordered, so there is no sales record to keep. Deleting it frees the email address to sign up again. Cannot be undone."
        >
          {owner ? (
            <DeleteAccountForm
              action={deleteUnusedCustomerAction.bind(null, customer.id)}
              name={customer.name}
              email={customer.email}
            />
          ) : (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Deleting an account is limited to owner accounts. Closing it is
              not -- that is the control above.
            </p>
          )}
        </Card>
      ) : null}
    </>
  );
}
