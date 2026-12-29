import { Badge } from "@/components/ui/form";
import type { OrderStatus, PaymentStatus } from "@/lib/orders-admin";

/**
 * The status chips, shared by the order list and the order page.
 *
 * In their own module rather than exported from page.tsx: Next only allows a
 * page module to export the default component and the route's own config, so a
 * stray helper export there is a build error.
 */

export function StatusBadge({ status }: { status: OrderStatus }) {
  const tone =
    status === "DELIVERED"
      ? "green"
      : status === "CANCELLED"
        ? "red"
        : status === "PENDING"
          ? "amber"
          : "neutral";
  return <Badge tone={tone}>{title(status)}</Badge>;
}

export function PaymentBadge({ payment }: { payment: PaymentStatus }) {
  const tone =
    payment === "PAID" ? "green" : payment === "REFUNDED" ? "neutral" : "amber";
  return <Badge tone={tone}>{title(payment)}</Badge>;
}

/** PENDING -> Pending, for an enum shown to a person. */
export function title(value: string): string {
  return value.charAt(0) + value.slice(1).toLowerCase();
}
