# WooCommerce import, phase one: CSV

Status: draft for approval
Date: 2026-11-16

## Intent

A shop owner who is moving off WooCommerce should be able to bring their
catalogue and their order history into this store without retyping any of it,
and without knowing anything about WordPress.

The person doing the import is assumed to be the shop's owner, not a developer.
They can find their way around the WooCommerce admin if they are told exactly
which menu to click, and that is the whole of what we may assume. They will not
run WP-CLI, they will not open phpMyAdmin, and they will not edit a CSV by hand
to make it fit a format we invented.

## Why now

The catalogue is the single largest barrier to adopting this store. A shop with
400 products will not retype 400 products, so without an importer the platform
is only viable for shops that are starting from nothing.

Success looks like: the owner of an existing WooCommerce shop exports from
WooCommerce, uploads the file here, and sees their products -- with variations,
prices, stock, categories and photographs -- on the storefront, in one sitting,
without asking anyone for help.

## Goals

1. Import **products** from WooCommerce's native product CSV export, with no
   mapping step and no editing: the file Woo produces is the file we accept.
   Simple and variable products both, including variations, attributes, prices,
   sale prices, stock, categories and images.
2. Import **order history** from any order-export CSV, via a column-mapping
   step, because WooCommerce core has no order exporter and the plugins that do
   it share no format.
3. **No product or order is written until the user has seen a preview** of what
   will happen and pressed a second button. (Preview does write the import's own
   bookkeeping rows; see step 4.)
4. **Re-runnable.** Importing the same file twice does not create a second copy
   of anything.
5. **Honest about failure.** Every row that did not import is listed, with the
   reason, in a report they can download.

## Non-goals

- **No live API connection.** That is phase two (approach A, below) and this
  design is deliberately shaped so that phase two reuses most of it.
- **No SQL dump parsing.** Rejected outright; see Approaches.
- **No customer accounts.** Imported orders are guest orders. Reasoning in
  "Customers" below.
- **No coupons, tax records, shipping zones, refund records, plugins, themes,
  blog posts or WordPress pages.** This store has nowhere to put most of them.
- **No downloadable, virtual, grouped or external/affiliate products.** Rows of
  those types are skipped and reported, not half-imported.
- **This is not a sync.** It is a one-way move, repeatable but not continuous.
  Nothing watches the WordPress site afterwards.

## Anti-goals

Things that would make this a failure even if it technically works:

- **Money landing wrong.** A `1,299.00` that becomes `1299` minor units instead
  of `129900` is worse than an import that refuses to run. Any ambiguity about a
  price column stops the import rather than guessing.
- **A half-written catalogue with no record of what got in.** If the import dies
  at row 900 of 2,000, the user must be able to see exactly where it stopped and
  resume, not start again and get duplicates.
- **Damage to products the owner entered by hand.** An import must never
  overwrite or delete existing data unless the user explicitly asked for that.
- **An import that cannot finish.** A 5,000-row file must not depend on one HTTP
  request surviving, on the tab staying open, or on a request timeout being
  generous.

## Constraints from the existing codebase

These are not negotiable; the importer bends to them.

- **Money is an integer of minor units** everywhere (`src/lib/money.ts`). Woo
  exports decimal majors. `parseMinor` exists and accepts `1,299.50`; it returns
  `null` on anything it does not like, and null must stop the row.
- **Every product has at least one variant.** A product with no options gets a
  single variant labelled `Default` (see `createProductAction`). A Woo *simple*
  product maps to exactly this shape.
- **Variants are the cartesian product of option values**, maintained by
  `syncVariantsForProduct()` in `src/lib/variants.ts`. We create options and
  values, call that, and then fill in per-variation price and stock -- we do not
  hand-create variant rows.
- **`ProductVariant.sku` is globally unique.** Woo does not require SKUs at all,
  and plenty of real shops have blank or duplicated ones. The importer generates
  one where it is missing, and suffixes `-2`, `-3` where two rows *within the
  same file* collide. A collision with an SKU **already in the store** is a
  different thing and is never resolved by suffixing -- see "Existing products"
  below.
- **Slugs are unique**, via `uniqueProductSlug()` / `uniqueCategorySlug()`.
- **Images go through `saveUpload()`**: decoded by sharp, re-encoded to WebP,
  written to `storage/uploads/`, 8MB cap, JPEG/PNG/WebP/AVIF only. That function
  takes a `File`; we will be holding a `Buffer` from a fetch.
- **`Order.number` is unique.** It is our idempotency key for orders.
- **`OrderItem` snapshots** name, SKU and price, and `variantId` is nullable with
  `ON DELETE SET NULL` -- so an imported order item for a product that was never
  imported is a legal, intended row.
- **There is no background job runner.** This is Next.js server actions and
  route handlers. Long work must be chunked and driven from somewhere.
- **Server action request bodies are small by default** (1MB). A 20MB product
  CSV cannot be a server action argument.
- **Payment is COD-only**, but `Order.paymentMethod` is a free string, so the
  original gateway name can be preserved as text.

## Approaches

Three ways to get WordPress data into this store were considered.

### A. Connect to the live store over the WooCommerce REST API

The owner generates a consumer key and secret in *WooCommerce → Settings →
Advanced → REST API* and pastes them in with their store URL. We page through
`/wc/v3/products`, `/products/<id>/variations`, `/orders` and `/customers`.

Strongest option on every axis except one: it needs the WordPress site to still
be running, on HTTPS, with pretty permalinks on and `/wp-json` not locked down
by a security plugin. It also covers orders natively, which CSV does not.

**Deferred to phase two, by the owner's decision.**

### B. Parse a SQL backup

Superficially the easiest thing to ask a non-technical user for, and by a wide
margin the hardest to build and the least reliable:

- Orders live in two entirely different schemas depending on the shop's Woo
  version. Since WooCommerce 8.2, new installs use High-Performance Order
  Storage (`wp_wc_orders` plus `wp_wc_order_addresses`,
  `wp_wc_order_operational_data`, `wp_wc_orders_meta`); older shops keep orders
  as `shop_order` rows in `wp_posts` with the detail in `wp_postmeta`. Both would
  have to be supported and detected.
- The table prefix is not reliably `wp_`.
- `wp_postmeta` is full of serialized PHP, including nested serialization in
  `_product_attributes`, so a PHP unserializer becomes a dependency.
- **Decisively: a SQL dump contains no images.** Media files live on disk in
  `wp-content/uploads`. Either the old site is still up -- in which case A is
  strictly better -- or the user must also supply a multi-gigabyte archive.

**Rejected.**

### C. CSV upload -- chosen for phase one

WooCommerce core ships a product CSV exporter (*Products → Export*), so the
product half needs no plugin and no mapping: we accept Woo's own column set
verbatim. The order half has no core exporter, so we accept *any* CSV and let
the user map their columns to ours once, remembering the mapping.

Works whether or not the old site is still running, needs no credentials, and
nothing is stored that could be used to reach into someone else's shop.

Its real cost is that images are still URLs pointing at the old site, so a shop
that has already gone dark will import with text intact and photographs missing.
That is stated plainly in the UI before the import starts.

**Decision: build C now, A later.** The parse-validate-preview-commit-report
pipeline, the batch bookkeeping and the image fetcher are all written so that
phase two swaps the *source* of the rows and reuses the rest.

## The design

### Where it lives

A new top-level admin section at `/admin/import`, added to `ADMIN_NAV` in
`src/app/admin/(shell)/nav-shared.ts` between "Pages" and "Appearance".

**OWNER only** (`requireOwner()`, as used by the sensitive actions in
`users/actions.ts`). This writes to every table that matters and fetches from
arbitrary URLs; it is not a job for a STAFF account.

### New data model

Two tables, and no new columns on `Product` or `Order`. Keeping the source
reference in its own table means the core schema does not grow a WordPress-shaped
field that every other part of the app has to ignore.

```
model ImportBatch {
  id          String   @id @default(cuid())
  kind        String                  // "products" | "orders"
  source      String   @default("csv-woocommerce")
  filename    String
  storagePath String                  // storage/imports/<uuid>.csv
  status      String                  // PENDING | PREVIEWED | RUNNING | DONE | FAILED | CANCELLED
  mapping     String?  @db.Text       // JSON: our field -> their column (orders only)
  options     String?  @db.Text       // JSON: updateExisting, importImages, defaultStatus...
  totalRows   Int      @default(0)
  doneRows    Int      @default(0)
  created     Int      @default(0)
  updated     Int      @default(0)
  skipped     Int      @default(0)
  failed      Int      @default(0)
  // The image pass is a second run over the same batch and keeps its own
  // counters, so a progress bar can say "products done, 1,204 of 2,610
  // photographs" instead of jumping backwards.
  imageTotal  Int      @default(0)
  imageDone   Int      @default(0)
  imageFailed Int      @default(0)
  startedById String
  createdAt   DateTime @default(now())
  finishedAt  DateTime?
  rows        ImportRow[]
}

model ImportRow {
  id        String   @id @default(cuid())
  batchId   String
  rowNumber Int                       // first file line of this unit, for the report
  sourceRef String                    // Woo product ID/SKU, or Woo order number
  targetId  String?                   // our Product/Order id, once written
  outcome   String                    // CREATED | UPDATED | SKIPPED | FAILED | PENDING
  message   String?  @db.Text
  batch     ImportBatch @relation(fields: [batchId], references: [id], onDelete: Cascade)
  @@index([batchId, outcome])
  @@index([batchId, rowNumber])
  @@index([batchId, sourceRef])
}
```

**A row is one product or one order, not one line of the file.** A variable
product occupies a parent line plus N variation lines, and an order occupies as
many lines as it has items (see "Mapping orders"); in both cases those lines
collapse into a single `ImportRow` whose `rowNumber` is the first line of the
group. This is what makes a chunk boundary safe -- a chunk can never split a
product across two transactions -- and it is what the progress bar counts.

Idempotency falls out of this: before writing a row we look for an earlier
`ImportRow` with the same `kind` and `sourceRef` and an outcome of CREATED or
UPDATED. If one exists and its target still exists, the row is skipped (or
updated, if the user asked for that).

### The pipeline

Five steps, each a separate screen, in this order.

**1. Upload.** A `POST` **route handler** at `/admin/import/upload`, not a server
action -- server action bodies are capped at 1MB and these files are not. The
handler checks the session, caps the file at 25MB, insists on `.csv`, streams it
to `storage/imports/<uuid>.csv`, and creates the `ImportBatch`.

A new `src/lib/import-storage.ts` owns that directory, mirroring the shape of
`uploads.ts` (closed set of roots, a resolver that refuses traversal, a delete
that tolerates ENOENT).

**The sweep deletes the stored CSV file only. `ImportBatch` and `ImportRow` are
permanent.** Re-runnability rests entirely on that ledger -- there is
deliberately no source-reference column on `Product` or `Order` -- so expiring
it at 30 days would turn "import the same file twice" from a no-op into a
duplicated catalogue, silently and only for people who waited a month. The rows
are a few hundred bytes each; the 25MB files are what is worth reclaiming.

There is no time-based housekeeping to hook into today
(`src/app/admin/(shell)/actions.ts` has only the manual `sweepCartsAction`), so
this is a new button beside that one, not a cron.

**2. Parse and detect.** We have a CSV *writer* (`src/lib/csv.ts`) and no
reader. Add `parseCsv()` to the same module, covering what RFC 4180 actually
requires -- quoted fields, doubled quotes inside them, embedded commas and
newlines, CRLF or LF, and an optional leading BOM -- plus one Woo-specific rule:
in the `Categories` column a backslash escapes a comma that is part of a name
(`Places\, People`), and `>` separates hierarchy levels.

If the header row contains `Type`, `SKU`, `Regular price` and `Parent`, this is a
Woo product export and no mapping is needed. Otherwise, for orders, we go to
step 3.

**3. Map (orders only).** Our fields down the left, a dropdown of their columns
on the right, prefilled by fuzzy header match (`Order Number` → `number`,
`Billing Email` → `email`, and so on). Required fields are marked; the user
cannot continue until each has a column. The chosen mapping is saved on the
batch and offered as the default next time.

**4. Preview.** The whole file is parsed, validated, and grouped into units.
**No catalogue or order data is written** -- but the `ImportRow` ledger *is*,
every unit as `PENDING`. That is deliberate and is the one thing preview
persists: it is bookkeeping, not store data, and writing it here is what lets
the commit step claim work without re-parsing a 25MB file on every chunk. A
batch abandoned at preview leaves nothing but its own rows behind.

The user sees a summary -- *"412 products (38 variable, 374 simple),
1,840 variations, 2,610 images, 12 rows with problems"* -- with the problem rows
listed. Alongside it, the options that affect the run:

- *Update products that already have this SKU* (default **off**: an import never
  touches existing data unless asked).
- *Download images from the old site* (default on; disabled with an explanation
  if the first few image URLs are unreachable).
- *Import products as* Draft / Published (default **Draft**, so a bad import is
  invisible to shoppers until the owner has looked at it).

**5. Commit, in chunks.** A server action `runImportChunk(batchId)` claims the
next ~25 pending rows, processes them in a transaction per row, updates the
batch counters, and returns progress. The client calls it in a loop and draws a
progress bar.

Chunking this way means no single request has to survive the whole job, and
because every row's outcome is in `ImportRow`, closing the tab is not a
catastrophe -- reopening the batch offers *Resume*, which picks up at the first
PENDING row.

**6. Report.** A download built with the existing `toCsv()` / `withBom()`:
row number, source reference, outcome, message. The place the user goes to find
out what the "12 rows with problems" actually were.

### Ordering, and the image pass

**Products must be imported before orders.** Order line items are matched to
variants by SKU, so the other order leaves every imported order itemless. The UI
enforces it: the order importer refuses to start while no product import has
ever completed, and says why.

The image pass is a distinct phase of the same batch, entered after the product
pass reaches DONE, with `status = IMAGES` and its own counters. **Its chunk size
is 5, not 25**: at a 15-second per-fetch cap, 25 images is a six-minute request,
which is precisely what chunking exists to avoid. Resume covers a batch that
finished its products and died among its photographs -- it re-enters at the
image pass, and already-fetched images are not re-fetched.

### Mapping WooCommerce products

| Woo CSV column | Here |
|---|---|
| `Name` | `Product.name`, and `slug` via `uniqueProductSlug()` |
| `Description` / `Short description` | `description` / `shortDesc` (truncated to 500, and HTML stripped to text) |
| `Published` | `status`: `1` → the chosen default status, `0`/`-1` → `DRAFT` |
| `Is featured?` | `isFeatured` |
| `Regular price` | `ProductVariant.compareAtMinor` when a sale price is present, else `priceMinor` |
| `Sale price` | `priceMinor` when present |
| `Stock` / `In stock?` | `ProductVariant.stock`; `In stock?` = 0 with no number means 0 |
| `Low stock amount` | `lowStockAt`, default 3 when blank |
| `Categories` | `Category` by name, created if missing. **Hierarchy is flattened**: this store's categories are a flat list, so `Home goods > Audio` becomes `Audio`, and that is reported. |
| `Images` | `ProductImage` rows, first URL at position 0 |
| `Attribute N name` / `value(s)` | `ProductOption` / `ProductOptionValue` |
| `Type = variable` + child `Type = variation` rows | options on the parent, then `syncVariantsForProduct()`, then per-variation price and stock written onto the matching variant |
| `Tags`, `Weight`, `Tax status`, `Shipping class`, `Upsells`, downloads | **dropped** -- no field here, and reported once per batch rather than once per row |

Woo groups a variable product's rows together but does not guarantee the parent
precedes its children, and `Parent` may be an SKU or `id:123`. So products are
built in two passes over the parsed rows: parents first, then variations matched
back to them.

Brands are not in the Woo export. Every imported product gets `brandId = null`,
which the schema explicitly permits.

#### Existing products

The `-2` suffix above applies only within a file. When a row's SKU already
belongs to a product in the store, the behaviour is:

- **`updateExisting` off (the default): skip the row and report it.** Never
  create a near-duplicate product carrying `SKU-2`, and never silently rewrite
  something the owner typed by hand. The report tells them which rows were
  skipped and which existing products they collided with, so turning the option
  on is an informed second run.
- **`updateExisting` on: update name, short description, description, category,
  featured flag, price, compare-at price, stock and low-stock threshold.**
  Deliberately *not* the slug (a live URL that search engines and customers'
  bookmarks already point at) and *not* the images (re-downloading an entire
  media library to change nothing is the common case).

An update **never destroys variants.** It writes onto variants that match by
SKU and leaves the rest alone; it does not re-run `syncVariantsForProduct()`,
because that function drops combinations that no longer exist and `CartItem`
cascades from variants -- an update would empty live shoppers' baskets. Adding
an option axis to an imported product stays a manual action on the product page,
where the consequence is visible.

#### Variable products and missing combinations

`syncVariantsForProduct()` builds the full cartesian product. WooCommerce does
not: a shop with Size(3) x Colour(2) commonly sells only four of the six
combinations. So after the sync:

- a generated variant with **no matching Woo variation row** is set
  `isActive = false` with stock 0, and counted in the report. It exists, because
  the schema's variant matrix requires it to, but it is not purchasable -- the
  shop never sold it.
- a **variation row that matches no generated variant** is a `FAILED` row, not a
  warning. Attribute values are first normalised before matching (trimmed,
  case-folded, and `pa_`-prefixed global taxonomy slugs reduced to their value),
  because Woo routinely exports `Blue`, `blue` and `pa_colour-blue` for the same
  thing. If it still does not match after that, the variation's price has
  nowhere to land, and a product going live at a template price is the
  money-landing-wrong anti-goal reached by a side road.

### Mapping orders

Our side of the mapping screen: `sourceNumber` (required -- their order number,
used to group rows and as the idempotency key, **not** written to
`Order.number`), `email` (required), `customerName`, `phone`, the six address
fields, `subtotal`, `shipping`, `discount`, `total` (required), `status`,
`paymentMethod`, `placedAt`, and the four line-item columns below.

#### Order numbers

**Imported orders get a freshly minted `ORD-` number**, from the same
`orderNumber()` generator every real order uses. The WooCommerce number is kept
as a reference on the order's `imported` event, and the admin order search
matches it, so the owner can still answer "what happened to order 1234?"

This is forced by `lookupOrderReceipt()` in `src/lib/orders.ts`, which tests
`/^ORD-\d{6}-[A-Z0-9]{6}$/` *before* it touches the database, and which
`claimOrderForMember()` wraps. An order numbered `1234` could never be opened by
its customer and never claimed into an account -- which would hollow out the
whole justification for guest-only imports. The random tail is also the only
thing standing between a sequential order number and an enumeration hole, per
the comment at `orders.ts:36`.

The cost, accepted knowingly: the number on a customer's old WooCommerce
confirmation email no longer resolves. The owner can look it up by it; the
customer cannot.

#### Line items

Phase one accepts **one layout: one CSV row per line item, with the order's
columns repeated on each row.** This is what the common free exporters produce
by default. Rows are grouped by the mapped `sourceNumber`; the order's own
fields are taken from the first row of a group, and each row contributes one
`OrderItem` via four mapped columns -- item SKU, item name, quantity, item total
(or unit price; whichever they have, the other is derived).

Grouping means an order's `ImportRow` covers several file lines, which is why a
row is a unit rather than a line.

Files using the other two layouts -- numbered column groups (`Item 1 SKU`,
`Item 2 SKU`...) or a single packed cell -- are detected at preview and the user
is told plainly: the orders will import with customers, addresses, statuses,
dates and totals, and with no product breakdown. That is a usable order history
and an honest one. Those layouts get real parsers in phase two, where the REST
API hands us items as structured JSON and the question disappears.

Status, as my call unless you say otherwise:

| Woo | Here |
|---|---|
| `pending`, `on-hold` | `PENDING` / `UNPAID` |
| `processing` | `CONFIRMED` / `PAID` |
| `completed` | `DELIVERED` / `PAID` |
| `cancelled`, `failed` | `CANCELLED` / `UNPAID` |
| `refunded` | `CANCELLED` / `REFUNDED` |

Other decisions on orders, all mine, all reversible:

- **Tax and fees are folded into `totalMinor`.** This store has no tax field. We
  take their subtotal, shipping and discount as given and their total as given;
  if the four do not reconcile, the difference is noted in the order's imported
  event rather than silently redistributed. The total the customer paid is the
  number that must survive.
- **`paymentMethod` carries the original gateway as text**, e.g.
  `Imported (stripe)`, so nobody later mistakes a Stripe order for a COD one.
- **Every imported order gets an `OrderEvent`** of type `imported` recording the
  file, the batch and any reconciliation note. This is what makes an imported
  order distinguishable from a real one forever after.
- **Line items are optional.** Many order exports are one row per order with no
  items. If items are absent, the order is imported with none and a single
  synthetic line is *not* invented. If items are present, each is matched to a
  `ProductVariant` by SKU; no match leaves `variantId` null, which the schema
  allows and `OrderItem`'s snapshot columns are designed for.
- **Dates:** `placedAt` from their column, parsed as UTC. Per the harness
  convention, anything date-shaped in this codebase is UTC; a local-time guess
  would shift every order by the shop's offset.
- **An unrecognised status is not a failure.** The file is explicitly "any CSV",
  so the value is lowercased and a `wc-` prefix stripped before the table is
  consulted; anything still unmatched imports as `PENDING` / `UNPAID` with the
  original string recorded in the `imported` event. Refusing an order over a
  plugin's custom status would throw away a real sale over a label.
- **Only `sourceNumber`, `email` and `total` are required.** `customerName`,
  `phone` and the address fields are non-null in the schema but may be empty
  strings, and an imported order with a blank address is better than a lost one
  -- order exports routinely omit shipping addresses for digital goods. The
  report lists which orders came in incomplete.
- **Importing an order never moves stock.** Historical orders were fulfilled
  long ago; decrementing would corrupt the stock numbers that just arrived from
  the product CSV. One consequence needs a guard: `cancelOrderAction()` in
  `src/lib/orders-admin.ts` unconditionally *increments* stock on cancel, so
  cancelling an imported order would invent units that were never taken. The
  builder adds a check there -- an order carrying an `imported` event does not
  restock on cancel -- which is a few lines and keeps the invariant honest.

### Customers

**Imported orders are guest orders** (`customerId = null`), and there is no
customer CSV import in this phase.

`Customer.passwordHash` is required, and WordPress password hashes are not
portable into bcrypt. Creating accounts would mean either fabricating unusable
hashes -- dead rows that no one can sign into -- or building an email
password-reset flow, which does not exist today (`members.ts` has only a
change-password that requires the current one). That is a new authentication
surface, and it does not belong inside an import feature.

The existing design already handles this better than an import could.
`claimOrderForMember()` lets a returning shopper register, enter their old order
number and the email on it, and attach their history to their new account --
with proof, rather than on a string match, which is exactly what the schema
comment on `Order.customerId` insists on. The customer's name, email, phone and
address all arrive on the order itself, so nothing is lost.

### Fetching images safely

Image URLs in the CSV point at a machine we do not control and the admin does
not necessarily trust. A new `fetchRemoteImage()` must:

- accept `http`/`https` only;
- resolve the hostname first and **refuse private, loopback, link-local,
  multicast and unique-local addresses** -- this is a server-side fetch with a
  URL supplied by a file, which is the textbook SSRF shape;
- re-check after each redirect, and allow at most three;
- cap the response at 8MB (`saveUpload`'s limit) and the request at ~15 seconds;
- require an image content type, and then ignore it, because `saveUpload`
  already re-encodes through sharp and that decode is the real check.

`saveUpload()` takes a `File`; the smallest honest change is to extract its body
into `saveImageBuffer(buffer, bucket)` and leave `saveUpload` as a thin wrapper,
so there is one re-encode path and not two.

Images are fetched in a **second pass**, after the products exist, so a dead
media server costs photographs and not the catalogue. Failures land in
`ImportRow` as a message, never as a stopped import.

### Testing

Fixture CSVs under `tests/fixtures/woo/`, exercised in the style of the existing
`tests/admin-e2e.mjs`:

- a Woo export with simple products only;
- one with a variable product, three variations, and the parent row *after* its
  children;
- prices as `1,299.00`, `1299`, `1299.5`, and `` (empty);
- a duplicate SKU, a missing SKU, and an SKU that already exists in the store;
- a category name containing an escaped comma, and a nested category;
- a description containing a quoted comma and an embedded newline;
- re-importing the same file twice and asserting nothing is duplicated;
- a variable product where Woo sold 4 of 6 combinations, asserting the other two
  come in `isActive = false`;
- a variation whose attribute value is `pa_colour-blue` against a parent listing
  `Blue`, asserting it matches after normalising, and one that genuinely does
  not match, asserting the row FAILS rather than silently keeping a template
  price;
- an import with `updateExisting` on against a product that has a cart item,
  asserting the cart still has it afterwards;
- an order CSV with three rows sharing one order number, asserting one order
  with three items and one `ImportRow`;
- an order CSV with no line items, and one with items whose SKUs do not exist;
- an order whose status is `wc-completed` and one whose status is a plugin's
  invention, asserting the second imports as PENDING rather than failing;
- an imported order cancelled afterwards, asserting stock does not move;
- an image URL that 404s and one pointing at `127.0.0.1`, asserting the second
  is refused rather than fetched.

## What is left to the builder

- The exact layout and wording of the five screens, within the existing admin
  look.
- Chunk size (25 is a starting guess, tune against a real 2,000-row file).
- The fuzzy header-matching list for the order mapping prefill.
- How much of the WooCommerce export walkthrough to put on the upload screen
  versus in `README.md`.
- Whether `parseCsv` streams or reads whole; at a 25MB cap, reading whole is
  defensible and much simpler.
