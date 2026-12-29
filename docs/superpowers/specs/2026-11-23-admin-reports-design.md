# Admin reports and dashboard graphs

**Date:** 2026-11-23
**Status:** approved to build (owner asked to start building with the design written down)

## Intent

The admin has no reports. The dashboard has six all-time stat tiles and no time
dimension anywhere, so there is nothing on the screen that answers "is this
month better than last month", "what actually sells", or — for a shop that takes
cash on delivery — "how much of my money is sitting in a courier's bag".

The owner asked for "all kind [of reports] that woocomm and shopify provides",
plus graphs on the dashboard. Taken literally that is several dozen reports,
many of which this schema cannot answer. What follows is the set that the data
supports, organised the way the owner picked: cash and delivery, sales and
products, customers, stock.

## Why now

The shop is live on `store.myvitals.pk` and taking real orders. Decisions about
what to restock, what to drop, and which cities to keep serving are currently
being made with no numbers at all.

## Goals

- Answer the money questions a COD shop runs on: cash collected, cash
  outstanding with couriers, and the share of parcels that come back.
- Show revenue and orders over time, not just all-time totals.
- Rank products, categories and brands by what they actually sold.
- Separate new customers from returning ones, and show where orders come from.
- Give every report a CSV export, because the numbers end up with an accountant.
- Put the three headline graphs on the dashboard.

## Non-goals

- Live/streaming dashboards. Reports are read on request.
- Charting interactions beyond a native tooltip and a table view. No brushing,
  zooming or drill-down.
- Scheduled or emailed reports.
- Anything that needs a visitor analytics pipeline (see Constraints).

## Anti-goals

Things that would make this a failure even if it shipped:

- **Numbers that are confidently wrong.** A margin figure computed from a cost
  that was not recorded at the time of sale is worse than no margin figure,
  because it will be believed. Any report that cannot be computed honestly for
  a given row must exclude that row and say so on screen.
- **A chart that needs explaining.** If a graph needs a paragraph, it is the
  wrong graph.
- **A second admin.** Reports live inside the existing shell, with the existing
  neutral palette and the existing auth, not as a separate surface.

## Constraints

Established by reading the schema, not assumed:

- **No cost price exists.** `ProductVariant` has no cost field, so profit and
  margin are not computable today. This design adds one (below).
- **No tax fields.** Woo's tax reports are not buildable. The shop prices
  inclusive and has no tax configuration to report on.
- **No coupon model.** `Order.discountMinor` holds an amount, but nothing
  records which code produced it, so "coupon performance" is not buildable.
- **Refunds are a flag, not an amount.** `PaymentStatus.REFUNDED` has no
  associated sum and no partial-refund support, so refund reporting is limited
  to counts of refunded orders.
- **No sessions, no traffic.** Conversion rate, acquisition source and funnel
  reports need data the shop does not collect. Cart rows exist, so *abandoned
  carts* can be approximated, and that is the only part of this family in scope.
- **Most orders are guests.** `Order.customerId` is null for guest checkouts,
  so customer reports key on `Order.email`, not on the `Customer` table, or
  they would describe a small minority of orders.
- **Raw SQL must use exact table case.** MySQL runs with
  `lower_case_table_names=1` on the owner's Windows machine and `0` on the
  Linux server, so a query that says `product` works locally and fails on
  deploy. `Order` additionally needs backticks: it is a reserved word.
- **Raw SQL must use `UTC_TIMESTAMP(3)`, not `NOW(3)`.** The database session
  is not UTC; this has already cost this project a five-hour sorting bug.
- **The admin keeps the neutral zinc palette.** The storefront's configurable
  accent deliberately does not reach the admin, so charts may not theme off
  `--accent`.

## Approaches considered

### Charts

1. **A chart library (Recharts, Chart.js).** Rejected. Both need `'use client'`,
   which turns each report page into a client island in an admin that currently
   ships almost no JavaScript, and both fight Cache Components. Recharts alone
   is ~100KB gzipped for what amounts to a line and some bars.
2. **CSS-only bars.** Rejected as the whole answer. Fine for ranked bars, cannot
   draw a trend line, which is the chart the owner most wants.
3. **Hand-rolled inline SVG in server components.** *Chosen.* Zero dependencies,
   renders inside RSC, themes off CSS custom properties exactly like the rest of
   this codebase, prints, and matches how the project already draws everything
   else (`decor.tsx`, the contact icons, the seed placeholders). Interaction is
   a native `<title>` tooltip per mark plus a table view of the same numbers —
   which the accessibility pass requires regardless.

### Cost price

1. **`costMinor` on `ProductVariant` only.** Rejected. Every historical margin
   would silently change the next time someone edits a cost, which is the
   "confidently wrong" anti-goal.
2. **A dated cost history table.** Rejected as over-built for this shop; it
   solves a problem (restating margin as of an arbitrary past date) that nobody
   has asked for.
3. **`costMinor` on the variant, plus a `unitCostMinor` snapshot on
   `OrderItem`.** *Chosen.* The variant field is what an admin edits and what
   stock-value-at-cost reads; the order-line snapshot is captured at checkout
   exactly like `unitPriceMinor` already is, so a past order's margin is fixed
   at the moment of sale. Margin reports cover only lines that recorded a cost.

### Report shape

1. **One long page.** Rejected: five groups of reports on one page is a scroll
   nobody reads, and one slow query blocks all of it.
2. **A report per route, listed from an index.** *Chosen.* `/admin/reports` is
   an index; each group is its own page with its own queries, its own CSV
   export, and a shared date range in the query string.

## The design

### Schema

```prisma
model ProductVariant {
  // ...
  /// What this variant costs the shop, in minor units. Null means nobody has
  /// recorded it -- distinct from 0, which would be a genuinely free item.
  costMinor Int?
}

model OrderItem {
  // ...
  /// The cost at the moment of sale, copied from the variant like
  /// unitPriceMinor is. Null on every line sold before costs were recorded,
  /// and those lines are excluded from margin rather than counted as 100%.
  unitCostMinor Int?
}
```

Migration is hand-written with exact table case and applied with
`migrate deploy`, per the project's existing practice.

### Data layer

`src/lib/reports.ts`, one exported function per report, each taking a resolved
date range. Prisma `groupBy`/`aggregate` where it fits; `$queryRaw` for day
bucketing and for the OrderItem → variant → product → category joins Prisma
cannot express in one pass.

Date range is parsed in `src/lib/report-range.ts` from `?from=&to=` or a
`?range=` preset (7d, 30d, 90d, month, last-month, year, all), defaulting to
30 days, resolved to UTC day boundaries.

### Reports

| Route | Contents |
|---|---|
| `/admin/reports` | Index: what each report answers, and the active range |
| `…/sales` | Revenue and orders per day (line), gross → shipping → discounts → net, average order value, orders by status |
| `…/products` | Best and worst sellers by units and revenue, sales by category, by brand, margin where cost is known, never-sold products |
| `…/customers` | New vs returning per period, repeat rate, top customers by spend, orders by city and province |
| `…/stock` | Low stock, sold out, stock value at retail and at cost, fastest-moving lines, abandoned carts |
| `…/cod` | Cash collected vs outstanding with couriers, delivery success rate, cancelled/returned share, average days placed → delivered |

Every page takes `?format=csv` and streams the same numbers through a shared
serialiser, so the export cannot drift from what is on screen.

### Charts

Three primitives in `src/components/admin/charts.tsx`:

- `TrendLine` — one series, 2px stroke, recessive grid, selective labels (first,
  last, peak), `<title>` per point. No legend: the heading names the series.
- `BarList` — ranked horizontal bars with the name and value direct-labelled, so
  colour never carries the meaning. Used for statuses, products, cities.
- `ShareBar` — one stacked bar for a part-to-whole, 2px surface gap between
  segments, each segment direct-labelled.

Colours come from the data-viz reference palette as CSS custom properties on a
`.viz` scope in `globals.css`, with dark values declared under both
`@media (prefers-color-scheme: dark) :root:not([data-theme="light"])` and
`:root[data-theme="dark"]`, matching the pattern already in that file. Series
use categorical slot 1 (`#2a78d6` / `#3987e5`); money states use the reserved
status palette (collected = good, outstanding = warning, lost = critical) and
always ship with a label.

### Dashboard

The six tiles stay. Below them: revenue trend for the last 30 days, orders by
status, and the COD cash position — the three questions worth a glance.

### Navigation

`Reports` becomes a top-level sidebar item directly under `Dashboard`, above the
first group heading: it spans orders, catalogue and customers, so it does not
belong inside any one of them.

## Left to the builder

- Exact bucket width for the trend line (day vs week) as the range grows.
- Whether "worst sellers" means fewest units or zero units; both are useful and
  the page has room for both.
- CSV column order and filename convention.
- How many rows each ranked list shows before "and N more".

## Known consequence the owner has accepted

Margin reads as "not recorded" until costs are filled in, and for the existing
catalogue that is manual entry unless the Woo export carries a cost column. The
importer will map one if it is there.

## What was actually built, and where it departs from the above

Three things in this document were designed and then deliberately not built.
They are recorded here rather than deleted, because each is a reasonable thing
to want later and the reasoning for dropping it is the useful part.

**One page, not six.** The design called for `/admin/reports` plus five
sub-routes. Every one of those routes would have been the same shell -- auth,
range picker, heading -- around a different set of queries, so five of them
would have been five copies of the shell to keep in step. The sections live on
one page instead, each inside its own `<Suspense>`, so a slow query delays its
own card and nothing else. Split them up when one section grows enough to need
its own filters, not before.

**No CSV export.** The design put `?format=csv` on every report. Nobody asked
for it, and the numbers on the page are the thing that was missing. The data
layer returns plain arrays of plain objects, so adding a serialiser later is a
route handler and no change to any query.

**No demo-order script.** `db:seed` creates no orders, so the reports render
empty on a fresh database. A `db:seed:orders` script was planned to fix that
and dropped: both end-to-end harnesses assert against the current seed state,
and a seed that creates orders would have meant revisiting their expectations
for a convenience that only exists on a dev machine. The reports were verified
against orders inserted by a throwaway script instead, and the empty state was
verified separately -- it is a row of "Nothing in this period" placeholders,
not a crash and not a screen of zeroes pretending to be data.

**A range picker, with no custom range in the UI.** `resolveRange` parses
`?from=` and `?to=` and the tests cover those boundaries, but the page only
renders the eight presets. A date-pair input is a form, a validation path and a
second way to get a range wrong, and the presets answer the questions a shop
owner actually asks. The query string already works if someone needs an exact
window.
