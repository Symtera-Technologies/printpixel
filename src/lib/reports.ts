import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { ReportRange } from "@/lib/report-range";

/**
 * Every number the reports screen and the dashboard graphs read.
 *
 * Raw SQL throughout, for two reasons Prisma cannot work around: it cannot
 * group by day, and the product rankings need OrderItem -> variant -> product
 * -> category in one pass.
 *
 * Two rules the SQL here must keep, both already paid for once in this
 * project:
 *   - exact table case. MySQL folds case on this machine and does not on the
 *     Linux server, so `order` works locally and breaks the deploy. `Order`
 *     also needs backticks: it is a reserved word.
 *   - no NOW(). The session is not UTC. Dates come in as bound parameters
 *     that the driver sends as UTC, and the day bucket is taken from the
 *     stored value, which Prisma writes in UTC.
 *
 * A cancelled order is not a sale. Every money figure here excludes
 * CANCELLED; the cancellation rate is reported separately, where it is the
 * point rather than a silent distortion.
 */

const NOT_CANCELLED = Prisma.sql`o.status <> 'CANCELLED'`;

/** `placedAt BETWEEN ...`, or nothing at all for an all-time range. */
function within(range: ReportRange): Prisma.Sql {
  if (range.from === null) return Prisma.sql`o.placedAt < ${range.to}`;
  return Prisma.sql`o.placedAt >= ${range.from} AND o.placedAt < ${range.to}`;
}

/** MySQL's expression for the start of this row's bucket. */
function bucketExpr(range: ReportRange): Prisma.Sql {
  switch (range.bucket) {
    case "day":
      return Prisma.sql`DATE_FORMAT(o.placedAt, '%Y-%m-%d')`;
    case "week":
      // Monday, via WEEKDAY() which is 0 on Monday whatever the locale is.
      return Prisma.sql`DATE_FORMAT(DATE_SUB(o.placedAt, INTERVAL WEEKDAY(o.placedAt) DAY), '%Y-%m-%d')`;
    case "month":
      return Prisma.sql`DATE_FORMAT(o.placedAt, '%Y-%m-01')`;
  }
}

/** MySQL hands back BigInt for COUNT and string/Decimal for SUM. */
function num(value: unknown): number {
  return value === null || value === undefined ? 0 : Number(value);
}

export type TrendPoint = { bucket: string; orders: number; revenueMinor: number };

export async function revenueTrend(range: ReportRange): Promise<TrendPoint[]> {
  const rows = await prisma.$queryRaw<
    { bucket: string; orders: bigint; revenue: unknown }[]
  >(Prisma.sql`
    SELECT ${bucketExpr(range)} AS bucket,
           COUNT(*) AS orders,
           SUM(o.totalMinor) AS revenue
      FROM \`Order\` o
     WHERE ${within(range)} AND ${NOT_CANCELLED}
     GROUP BY bucket
     ORDER BY bucket
  `);

  return rows.map((row) => ({
    bucket: row.bucket,
    orders: num(row.orders),
    revenueMinor: num(row.revenue),
  }));
}

export type SalesSummary = {
  orders: number;
  grossMinor: number;
  shippingMinor: number;
  discountMinor: number;
  netMinor: number;
  averageOrderMinor: number;
  itemsSold: number;
};

export async function salesSummary(range: ReportRange): Promise<SalesSummary> {
  const [row] = await prisma.$queryRaw<
    {
      orders: bigint;
      gross: unknown;
      shipping: unknown;
      discount: unknown;
      net: unknown;
    }[]
  >(Prisma.sql`
    SELECT COUNT(*) AS orders,
           SUM(o.subtotalMinor) AS gross,
           SUM(o.shippingMinor) AS shipping,
           SUM(o.discountMinor) AS discount,
           SUM(o.totalMinor) AS net
      FROM \`Order\` o
     WHERE ${within(range)} AND ${NOT_CANCELLED}
  `);

  const [items] = await prisma.$queryRaw<{ qty: unknown }[]>(Prisma.sql`
    SELECT SUM(i.qty) AS qty
      FROM OrderItem i
      JOIN \`Order\` o ON o.id = i.orderId
     WHERE ${within(range)} AND ${NOT_CANCELLED}
  `);

  const orders = num(row?.orders);
  const netMinor = num(row?.net);

  return {
    orders,
    grossMinor: num(row?.gross),
    shippingMinor: num(row?.shipping),
    discountMinor: num(row?.discount),
    netMinor,
    averageOrderMinor: orders === 0 ? 0 : Math.round(netMinor / orders),
    itemsSold: num(items?.qty),
  };
}

export type StatusCount = { status: string; orders: number; revenueMinor: number };

/** Includes CANCELLED: on this report the cancellations are the point. */
export async function ordersByStatus(range: ReportRange): Promise<StatusCount[]> {
  const rows = await prisma.$queryRaw<
    { status: string; orders: bigint; revenue: unknown }[]
  >(Prisma.sql`
    SELECT o.status AS status, COUNT(*) AS orders, SUM(o.totalMinor) AS revenue
      FROM \`Order\` o
     WHERE ${within(range)}
     GROUP BY o.status
  `);

  // Fixed pipeline order, so the chart reads as a funnel rather than by size.
  const order = [
    "PENDING",
    "CONFIRMED",
    "PACKED",
    "SHIPPED",
    "DELIVERED",
    "CANCELLED",
  ];

  return rows
    .map((row) => ({
      status: row.status,
      orders: num(row.orders),
      revenueMinor: num(row.revenue),
    }))
    .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
}

export type CashPosition = {
  collectedMinor: number;
  outstandingMinor: number;
  refundedMinor: number;
  lostMinor: number;
  deliveredOrders: number;
  cancelledOrders: number;
  openOrders: number;
  /** Null until at least one order has actually been delivered. */
  avgDaysToDeliver: number | null;
};

/**
 * The COD money question: what has been collected, what is still out with a
 * courier, and what came back. `lostMinor` is the value of cancelled orders --
 * for a COD shop that is mostly refused-on-delivery, which is the real cost of
 * doing business this way.
 */
export async function cashPosition(range: ReportRange): Promise<CashPosition> {
  const [row] = await prisma.$queryRaw<
    {
      collected: unknown;
      outstanding: unknown;
      refunded: unknown;
      lost: unknown;
      delivered: bigint;
      cancelled: bigint;
      openCount: bigint;
      avgDays: unknown;
    }[]
  >(Prisma.sql`
    SELECT
      SUM(CASE WHEN o.paymentStatus = 'PAID' AND o.status <> 'CANCELLED'
               THEN o.totalMinor ELSE 0 END) AS collected,
      SUM(CASE WHEN o.paymentStatus = 'UNPAID' AND o.status <> 'CANCELLED'
               THEN o.totalMinor ELSE 0 END) AS outstanding,
      SUM(CASE WHEN o.paymentStatus = 'REFUNDED' THEN o.totalMinor ELSE 0 END) AS refunded,
      SUM(CASE WHEN o.status = 'CANCELLED' THEN o.totalMinor ELSE 0 END) AS lost,
      SUM(o.status = 'DELIVERED') AS delivered,
      SUM(o.status = 'CANCELLED') AS cancelled,
      SUM(o.status IN ('PENDING','CONFIRMED','PACKED','SHIPPED')) AS openCount,
      AVG(CASE WHEN o.deliveredAt IS NOT NULL
               THEN TIMESTAMPDIFF(HOUR, o.placedAt, o.deliveredAt) END) / 24 AS avgDays
      FROM \`Order\` o
     WHERE ${within(range)}
  `);

  return {
    collectedMinor: num(row?.collected),
    outstandingMinor: num(row?.outstanding),
    refundedMinor: num(row?.refunded),
    lostMinor: num(row?.lost),
    deliveredOrders: num(row?.delivered),
    cancelledOrders: num(row?.cancelled),
    openOrders: num(row?.openCount),
    avgDaysToDeliver:
      row?.avgDays === null || row?.avgDays === undefined
        ? null
        : Number(row.avgDays),
  };
}

export type ProductSales = {
  name: string;
  sku: string;
  units: number;
  revenueMinor: number;
  /** Null when any line in the total had no recorded cost. */
  marginMinor: number | null;
};

/**
 * Best sellers.
 *
 * Grouped by the snapshotted product name, not by productId: a line whose
 * variant was deleted keeps its name and should still count. Margin is null
 * for a product with any uncosted line, rather than understating it by
 * treating the missing cost as zero.
 */
export async function topProducts(
  range: ReportRange,
  limit = 10,
): Promise<ProductSales[]> {
  const rows = await prisma.$queryRaw<
    {
      name: string;
      sku: string;
      units: unknown;
      revenue: unknown;
      cost: unknown;
      uncosted: bigint;
    }[]
  >(Prisma.sql`
    SELECT i.productName AS name,
           MIN(i.sku) AS sku,
           SUM(i.qty) AS units,
           SUM(i.lineTotalMinor) AS revenue,
           SUM(i.unitCostMinor * i.qty) AS cost,
           SUM(i.unitCostMinor IS NULL) AS uncosted
      FROM OrderItem i
      JOIN \`Order\` o ON o.id = i.orderId
     WHERE ${within(range)} AND ${NOT_CANCELLED}
     GROUP BY i.productName
     ORDER BY revenue DESC
     LIMIT ${limit}
  `);

  return rows.map((row) => ({
    name: row.name,
    sku: row.sku,
    units: num(row.units),
    revenueMinor: num(row.revenue),
    marginMinor:
      num(row.uncosted) > 0 ? null : num(row.revenue) - num(row.cost),
  }));
}

export type GroupSales = { name: string; units: number; revenueMinor: number };

/** Sales by category, through the join table a product now sits in. */
export async function salesByCategory(range: ReportRange): Promise<GroupSales[]> {
  const rows = await prisma.$queryRaw<
    { name: string; units: unknown; revenue: unknown }[]
  >(Prisma.sql`
    SELECT c.name AS name, SUM(i.qty) AS units, SUM(i.lineTotalMinor) AS revenue
      FROM OrderItem i
      JOIN \`Order\` o ON o.id = i.orderId
      JOIN ProductVariant v ON v.id = i.variantId
      JOIN ProductCategory pc ON pc.productId = v.productId AND pc.position = 0
      JOIN Category c ON c.id = pc.categoryId
     WHERE ${within(range)} AND ${NOT_CANCELLED}
     GROUP BY c.id
     ORDER BY revenue DESC
  `);

  return rows.map((row) => ({
    name: row.name,
    units: num(row.units),
    revenueMinor: num(row.revenue),
  }));
}

export async function salesByBrand(range: ReportRange): Promise<GroupSales[]> {
  const rows = await prisma.$queryRaw<
    { name: string; units: unknown; revenue: unknown }[]
  >(Prisma.sql`
    SELECT b.name AS name, SUM(i.qty) AS units, SUM(i.lineTotalMinor) AS revenue
      FROM OrderItem i
      JOIN \`Order\` o ON o.id = i.orderId
      JOIN ProductVariant v ON v.id = i.variantId
      JOIN Product p ON p.id = v.productId
      JOIN Brand b ON b.id = p.brandId
     WHERE ${within(range)} AND ${NOT_CANCELLED}
     GROUP BY b.id
     ORDER BY revenue DESC
  `);

  return rows.map((row) => ({
    name: row.name,
    units: num(row.units),
    revenueMinor: num(row.revenue),
  }));
}

export type CustomerSplit = {
  newCustomers: number;
  returningCustomers: number;
  repeatOrders: number;
};

/**
 * New versus returning, keyed on email rather than customerId: most orders are
 * guest orders with no account, so counting accounts would describe a small
 * minority of the shop. "New" means this is the first order that address ever
 * placed, anywhere in the shop's history -- not just inside the range.
 */
export async function customerSplit(range: ReportRange): Promise<CustomerSplit> {
  const [row] = await prisma.$queryRaw<
    { newCustomers: bigint; returning: bigint; repeatOrders: bigint }[]
  >(Prisma.sql`
    SELECT
      SUM(first.firstAt >= ${range.from ?? new Date(0)}) AS newCustomers,
      SUM(first.firstAt <  ${range.from ?? new Date(0)}) AS returning,
      SUM(o.placedAt > first.firstAt) AS repeatOrders
      FROM \`Order\` o
      JOIN (
        SELECT email, MIN(placedAt) AS firstAt
          FROM \`Order\`
         WHERE status <> 'CANCELLED'
         GROUP BY email
      ) first ON first.email = o.email
     WHERE ${within(range)} AND ${NOT_CANCELLED}
  `);

  return {
    newCustomers: num(row?.newCustomers),
    returningCustomers: num(row?.returning),
    repeatOrders: num(row?.repeatOrders),
  };
}

export type CustomerRow = {
  email: string;
  name: string;
  orders: number;
  spentMinor: number;
};

export async function topCustomers(
  range: ReportRange,
  limit = 10,
): Promise<CustomerRow[]> {
  const rows = await prisma.$queryRaw<
    { email: string; name: string; orders: bigint; spent: unknown }[]
  >(Prisma.sql`
    SELECT o.email AS email,
           MAX(o.customerName) AS name,
           COUNT(*) AS orders,
           SUM(o.totalMinor) AS spent
      FROM \`Order\` o
     WHERE ${within(range)} AND ${NOT_CANCELLED}
     GROUP BY o.email
     ORDER BY spent DESC
     LIMIT ${limit}
  `);

  return rows.map((row) => ({
    email: row.email,
    name: row.name,
    orders: num(row.orders),
    spentMinor: num(row.spent),
  }));
}

export type PlaceRow = {
  place: string;
  orders: number;
  revenueMinor: number;
  cancelled: number;
};

/** Where orders come from, and where they fail: cancellations by city. */
export async function ordersByCity(
  range: ReportRange,
  limit = 12,
): Promise<PlaceRow[]> {
  const rows = await prisma.$queryRaw<
    { place: string; orders: bigint; revenue: unknown; cancelled: bigint }[]
  >(Prisma.sql`
    SELECT o.city AS place,
           COUNT(*) AS orders,
           SUM(CASE WHEN o.status <> 'CANCELLED' THEN o.totalMinor ELSE 0 END) AS revenue,
           SUM(o.status = 'CANCELLED') AS cancelled
      FROM \`Order\` o
     WHERE ${within(range)}
     GROUP BY o.city
     ORDER BY orders DESC
     LIMIT ${limit}
  `);

  return rows.map((row) => ({
    place: row.place,
    orders: num(row.orders),
    revenueMinor: num(row.revenue),
    cancelled: num(row.cancelled),
  }));
}

export type StockSummary = {
  lowStock: number;
  soldOut: number;
  retailValueMinor: number;
  /** Null-costed variants are skipped, so this understates rather than guesses. */
  costValueMinor: number;
  uncostedVariants: number;
};

export async function stockSummary(): Promise<StockSummary> {
  const [row] = await prisma.$queryRaw<
    {
      low: bigint;
      soldOut: bigint;
      retail: unknown;
      cost: unknown;
      uncosted: bigint;
    }[]
  >(Prisma.sql`
    SELECT
      SUM(v.stock > 0 AND v.stock <= v.lowStockAt) AS low,
      SUM(v.stock = 0) AS soldOut,
      SUM(v.stock * v.priceMinor) AS retail,
      SUM(v.stock * COALESCE(v.costMinor, 0)) AS cost,
      SUM(v.costMinor IS NULL) AS uncosted
      FROM ProductVariant v
      JOIN Product p ON p.id = v.productId
     WHERE v.isActive = 1 AND p.trackInventory = 1
  `);

  return {
    lowStock: num(row?.low),
    soldOut: num(row?.soldOut),
    retailValueMinor: num(row?.retail),
    costValueMinor: num(row?.cost),
    uncostedVariants: num(row?.uncosted),
  };
}

export type DeadStockRow = { name: string; sku: string; stock: number };

/** Active, in stock, and never sold in the range. The restock-decision list. */
export async function neverSold(
  range: ReportRange,
  limit = 10,
): Promise<DeadStockRow[]> {
  return prisma.$queryRaw<DeadStockRow[]>(Prisma.sql`
    SELECT p.name AS name, v.sku AS sku, v.stock AS stock
      FROM ProductVariant v
      JOIN Product p ON p.id = v.productId
     WHERE v.isActive = 1
       AND p.status = 'PUBLISHED'
       AND v.stock > 0
       AND NOT EXISTS (
         SELECT 1 FROM OrderItem i
           JOIN \`Order\` o ON o.id = i.orderId
          WHERE i.variantId = v.id AND ${within(range)} AND ${NOT_CANCELLED}
       )
     ORDER BY v.stock DESC
     LIMIT ${limit}
  `);
}
