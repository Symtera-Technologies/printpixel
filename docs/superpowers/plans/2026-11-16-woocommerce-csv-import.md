# WooCommerce CSV Import (Phase One) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An OWNER can upload a WooCommerce product CSV and an order CSV at `/admin/import`, preview exactly what will happen, and commit it in resumable chunks with a downloadable report of every row that did not make it.

**Architecture:** All WooCommerce-shaped parsing and mapping lives in pure modules under `src/lib/import/` with no `server-only` import, so it is unit-testable with `node:test` and reusable verbatim by the phase-two REST API importer. Database writes live in three chunk runners (`run-products`, `run-orders`, `run-images`) driven in a loop by the client, with `ImportRow` as both the progress ledger and the idempotency key.

**Tech Stack:** Next.js 16.4.3 (App Router, Server Actions, route handlers), Prisma 7 with the MariaDB adapter, Zod 4, sharp, Tailwind 4, `node:test` via tsx for unit tests, and the existing `.mjs` HTTP harness style for end-to-end.

**Spec:** `docs/superpowers/specs/2026-11-16-woocommerce-csv-import-design.md`

## Global Constraints

- Money is an integer of **minor units** everywhere. Parse with `parseMinor()` from `src/lib/money.ts`; a `null` return fails the row and never becomes `0`.
- Every product has **at least one variant**. A Woo *simple* product becomes one variant labelled `Default`.
- Variants are created only by `syncVariantsForProduct()` from `src/lib/variants.ts`, never hand-inserted.
- `ProductVariant.sku` is globally unique. Generate when missing; suffix `-2`, `-3` only for collisions **within one file**.
- Images go through sharp re-encoding into `storage/uploads/`; 8MB cap; JPEG/PNG/WebP/AVIF only.
- `Order.number` is always minted by `orderNumber()` in `src/lib/orders.ts`, never taken from the file.
- Every module under `src/lib/import/` **must not** import `server-only`, `./prisma`, or anything that does. Server-side work lives in `src/lib/import-storage.ts` and the three `run-*.ts` runners.
- Dates are parsed and stored as **UTC**.
- The whole feature is `requireOwner()`, never `requireAdmin()`.
- Upload cap: **25MB**, `.csv` only. Product chunk size **25**; image chunk size **5**; per-image fetch timeout **15s**, max **3** redirects.
- Default import options: `updateExisting` **off**, `importImages` **on**, product status **DRAFT**.

## Review Focus

1. **A CSV that round-tripped through Excel** arrives with a UTF-8 BOM and CRLF line endings; the first header must be `ID`, not `﻿ID`, or Woo detection fails on a valid export. *(Task 1)*
2. **A European-format price** (`1.299,00`) must fail its row with a message, never be mangled into `129900` or silently become `0`. *(Task 4)*
3. **Two browser tabs committing the same batch** must not import any row twice; chunk claiming is a conditional write, not a read-then-write. *(Task 7)*
4. **An image URL that redirects to a private address after the first hop** must be refused — guarding only the original hostname is the classic bypass. *(Task 6)*
5. **A file that is neither a Woo product export nor mappable** (garbage header, zero rows, headers only) must refuse with a readable reason rather than throw. *(Tasks 4, 11)*

---

### Task 1: CSV reader and WooCommerce list splitting

**Files:**
- Modify: `src/lib/csv.ts`
- Create: `tests/unit/csv.test.ts`
- Modify: `package.json` (add `test:unit` script)

**Interfaces:**
- Consumes: nothing.
- Produces: `parseCsv(text: string): string[][]`, `splitWooList(value: string): string[]`, `wooLeafCategory(value: string): string`

- [ ] **Step 1: Add the `test:unit` script to `package.json`**

```json
"test:unit": "node --import tsx --test \"tests/unit/**/*.test.ts\""
```

- [ ] **Step 2: Write the failing tests in `tests/unit/csv.test.ts`**

Using `node:test` and `node:assert/strict`:

```ts
test("parses quoted fields with embedded commas and newlines")
  // '"a,b","c\nd"' -> [["a,b", "c\nd"]]
test("un-doubles quotes inside a quoted field")
  // '"he said ""hi"""' -> [['he said "hi"']]
test("strips a leading UTF-8 BOM from the first field")
  // "﻿ID,Type\r\n1,simple\r\n" -> [["ID","Type"],["1","simple"]]
test("accepts CRLF and LF in the same file")
test("ignores a trailing newline rather than emitting an empty row")
test("keeps an empty field as an empty string")
  // "a,,b" -> [["a","","b"]]
test("splitWooList splits on commas but not on a backslash-escaped comma")
  // "Places\\, People, Cities" -> ["Places, People", "Cities"]
test("wooLeafCategory takes the last level of a hierarchy")
  // "Home goods > Audio" -> "Audio"; "Audio" -> "Audio"
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npm run test:unit`
Expected: FAIL — `parseCsv is not a function`

- [ ] **Step 4: Implement the three functions in `src/lib/csv.ts`**

A single character-by-character state machine for `parseCsv` (in-quotes / out-of-quotes), not a regex or a `split`. Keep it beside `toCsv` with a comment explaining that this module is now read *and* write, and that the reader deliberately has no library behind it for the same reason the writer doesn't.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm run test:unit`
Expected: PASS, 8 tests

- [ ] **Step 6: Commit**

```bash
git add package.json src/lib/csv.ts tests/unit/csv.test.ts
git commit -m "feat(csv): read CSV as well as write it"
```

---

### Task 2: `ImportBatch` and `ImportRow` schema

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<timestamp>_import_batches/migration.sql` (generated)

**Interfaces:**
- Consumes: nothing.
- Produces: the `ImportBatch` and `ImportRow` models and the generated client types.

- [ ] **Step 1: Add both models to `prisma/schema.prisma`**

Exactly as in the spec's "New data model" section, in a new `// ------ imports` section at the end of the file, plus one field the spec does not list:

```prisma
  claimToken String?   // set by claimRows(); see Task 7 for why
```

on `ImportRow`, with `@@index([batchId, claimToken])`. No new columns on `Product` or `Order`.

- [ ] **Step 2: Create and apply the migration**

Run: `npm run db:migrate -- --name import_batches`
Expected: migration created and applied; `npm run db:generate` runs as part of it.

- [ ] **Step 3: Verify the client types compile**

Run: `npm run typecheck`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(db): batches and rows for the WooCommerce import"
```

---

### Task 3: Import file storage

**Files:**
- Create: `src/lib/import-storage.ts`
- Create: `tests/unit/import-storage.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `saveImportFile(file: File): Promise<{ storagePath: string; bytes: number }>`, `readImportFile(storagePath: string): Promise<string>`, `deleteImportFile(storagePath: string): Promise<void>`, `class ImportStorageError extends Error`

- [ ] **Step 1: Write the failing tests in `tests/unit/import-storage.test.ts`**

`saveImportFile`/`readImportFile` touch disk but not the database, so they are unit-testable. Tests:

```ts
test("rejects a file over 25MB with ImportStorageError")
test("rejects a file that is 0 bytes")
test("rejects a filename that is not .csv")
test("round-trips content through save then read")
test("readImportFile refuses a path outside the import root")
  // "../../../etc/passwd" and "storage/imports/../uploads/x" both throw
test("deleteImportFile tolerates a file that is already gone")
```

- [ ] **Step 2: Run to verify failure**

Run: `npm run test:unit`
Expected: FAIL — module not found

- [ ] **Step 3: Implement `src/lib/import-storage.ts`**

Mirror the shape of `src/lib/uploads.ts`: `import "server-only"`, a single `STORAGE_ROOT` of `storage/imports`, a `resolveStored` that refuses anything escaping it (reuse that function's `path.resolve` + prefix check, including the `\0` test), and a delete that returns on `ENOENT`. Name files `<uuid>.csv`; keep the original filename only in the database.

- [ ] **Step 4: Run to verify the tests pass**

Run: `npm run test:unit`
Expected: PASS

- [ ] **Step 5: Add `storage/imports/` to `.gitignore` if `storage/uploads/` is listed there**

- [ ] **Step 6: Commit**

```bash
git add src/lib/import-storage.ts tests/unit/import-storage.test.ts .gitignore
git commit -m "feat(import): a storage root for uploaded CSVs"
```

---

### Task 4: WooCommerce product row parser

**Files:**
- Create: `src/lib/import/types.ts`
- Create: `src/lib/import/woo-products.ts`
- Create: `tests/unit/woo-products.test.ts`
- Create: `tests/fixtures/woo/products-simple.csv`
- Create: `tests/fixtures/woo/products-variable.csv`

**Interfaces:**
- Consumes: `parseCsv`, `splitWooList`, `wooLeafCategory` (Task 1); `parseMinor` from `src/lib/money.ts`.
- Produces:

```ts
export type RowOutcome = "CREATED" | "UPDATED" | "SKIPPED" | "FAILED" | "PENDING";
export type ParsedUnit<T> = {
  rowNumber: number;        // first file line of the group, 1-based
  sourceRef: string;
  data: T | null;
  error: string | null;     // non-null means the unit is FAILED
};
export type WooVariantDraft = {
  sku: string | null;
  optionValues: Record<string, string>;  // option name -> raw value
  priceMinor: number;
  compareAtMinor: number | null;
  stock: number;
  lowStockAt: number;
};
export type WooProductDraft = {
  name: string;
  shortDesc: string | null;
  description: string | null;
  published: boolean;
  isFeatured: boolean;
  categoryName: string | null;
  imageUrls: string[];
  options: { name: string; values: string[] }[];
  variants: WooVariantDraft[];
};
```

```ts
export function isWooProductHeader(headers: string[]): boolean
export function normaliseAttributeValue(value: string): string
export function parseWooProducts(rows: string[][]): {
  units: ParsedUnit<WooProductDraft>[];
  droppedColumns: string[];
}
```

- [ ] **Step 1: Write the two fixture CSVs**

`products-simple.csv`: Woo's real header row (the full column list from the spec's mapping table), three simple products. One has `Regular price` `1,299.00` and no sale price; one has regular `500` and sale `399.50`; one has a blank SKU. One has `Categories` of `Home goods > Audio` and one of `Places\, People`.

`products-variable.csv`: one variable product with options `Size` (S, M, L) and `Colour` (Blue, Red) where only four combinations exist as `variation` rows, **with the parent row placed last**, one variation using `pa_colour-blue` where the parent says `Blue`, and one variation whose `Attribute 1 value(s)` is `Green` — a value the parent never lists.

- [ ] **Step 2: Write the failing tests in `tests/unit/woo-products.test.ts`**

```ts
test("isWooProductHeader accepts a real Woo export header")
test("isWooProductHeader rejects a header missing Parent")
test("a simple product becomes one draft with a single Default-bound variant")
test("regular price alone becomes priceMinor with no compareAt")
  // "1,299.00" -> priceMinor 129900, compareAtMinor null
test("a sale price becomes priceMinor and regular becomes compareAtMinor")
  // regular 500, sale 399.50 -> priceMinor 39950, compareAtMinor 50000
test("a European decimal comma fails the unit with a readable error")
  // "1.299,00" -> data null, error mentions the column and the value
test("a blank price fails the unit rather than importing as free")
test("a nested category keeps only its leaf")
test("a category name with an escaped comma survives intact")
test("a variable product collects its variations even when the parent row is last")
test("a variation referencing its parent by id: resolves")
test("normaliseAttributeValue folds case, trims, and strips a pa_ taxonomy prefix")
  // "pa_colour-blue" -> "blue"; " Blue " -> "blue"
test("a variation whose value is absent from the parent's list is reported on the unit")
test("Published 0 and -1 both yield published false")
test("dropped columns are reported once, not per row")
  // droppedColumns includes "Tags", "Weight (kg)", "Tax status"
test("a header-only file yields no units and no error")
```

- [ ] **Step 3: Run to verify failure**

Run: `npm run test:unit`
Expected: FAIL — module not found

- [ ] **Step 4: Implement `src/lib/import/types.ts` and `src/lib/import/woo-products.ts`**

Two passes over the rows, as the spec requires: collect every `Type` of `simple`/`variable` into a map keyed by both Woo `ID` and `SKU`, then attach each `variation` row to its parent via `Parent` (an SKU, or `id:123`). `sourceRef` is the Woo `ID` when present, else the SKU. A `variation` row whose parent is missing is its own FAILED unit. Rows whose `Type` is `grouped`, `external`, `variable-subscription` or anything unrecognised are units with an error naming the type.

For a `simple` product, emit one `WooVariantDraft` with an empty `optionValues`. Do not import `Attribute N` columns whose `value(s)` is blank.

- [ ] **Step 5: Run to verify the tests pass**

Run: `npm run test:unit`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src/lib/import tests/unit/woo-products.test.ts tests/fixtures/woo
git commit -m "feat(import): parse a WooCommerce product export"
```

---

### Task 5: Order CSV mapping and row parser

**Files:**
- Create: `src/lib/import/mapping.ts`
- Create: `src/lib/import/woo-orders.ts`
- Create: `tests/unit/woo-orders.test.ts`
- Create: `tests/fixtures/woo/orders-row-per-item.csv`
- Create: `tests/fixtures/woo/orders-numbered-columns.csv`

**Interfaces:**
- Consumes: Task 1, Task 4's `ParsedUnit`.
- Produces:

```ts
// mapping.ts
export type OrderField = { key: string; label: string; required: boolean };
export const ORDER_FIELDS: readonly OrderField[];   // keys listed in Step 4
export function suggestMapping(headers: string[]): Record<string, string>;
export function missingRequired(mapping: Record<string, string>): string[];

// woo-orders.ts
export type ItemLayout = "row-per-item" | "numbered-columns" | "packed" | "none";
export function detectItemLayout(headers: string[]): ItemLayout;
export function mapWooStatus(raw: string): {
  status: "PENDING" | "CONFIRMED" | "PACKED" | "SHIPPED" | "DELIVERED" | "CANCELLED";
  paymentStatus: "UNPAID" | "PAID" | "REFUNDED";
  recognised: boolean;
};
export type WooOrderItemDraft = {
  sku: string | null; productName: string; qty: number; unitPriceMinor: number;
};
export type WooOrderDraft = {
  sourceNumber: string; email: string; customerName: string; phone: string;
  address1: string; address2: string | null; city: string; state: string;
  postalCode: string; country: string;
  subtotalMinor: number; shippingMinor: number; discountMinor: number; totalMinor: number;
  status: ...; paymentStatus: ...; sourceStatus: string;
  paymentMethod: string; placedAt: Date;
  items: WooOrderItemDraft[];
  reconcileNote: string | null;
};
export function parseWooOrders(
  rows: string[][], mapping: Record<string, string>,
): { units: ParsedUnit<WooOrderDraft>[]; layout: ItemLayout };
```

- [ ] **Step 1: Write the two fixture CSVs**

`orders-row-per-item.csv`: headers `Order Number, Order Status, Order Date, Customer Email, Customer Name, Billing Phone, Shipping Address 1, Shipping City, Shipping State, Shipping Postcode, Shipping Country, Order Subtotal, Order Shipping, Order Discount, Order Total, Payment Method, Item SKU, Item Name, Item Quantity, Item Total`. Three rows for order `1001` (three items), one row for `1002` with a blank address and status `wc-completed`, and one row for `1003` with status `awaiting-pickup` (a plugin invention) whose subtotal + shipping − discount does not equal its total.

`orders-numbered-columns.csv`: one order with `Item 1 SKU`, `Item 1 Qty`, `Item 2 SKU`, `Item 2 Qty`.

- [ ] **Step 2: Write the failing tests in `tests/unit/woo-orders.test.ts`**

```ts
test("suggestMapping matches Customer Email to email and Order Number to sourceNumber")
test("suggestMapping leaves a field unmatched rather than guessing wildly")
test("missingRequired names sourceNumber, email and total when unmapped")
test("detectItemLayout finds row-per-item from Item SKU plus a repeated order number")
test("detectItemLayout finds numbered-columns from Item 1 SKU")
test("detectItemLayout returns none when no item columns are present")
test("three rows sharing an order number become one unit with three items")
  // units.length === 1, items.length === 3, rowNumber === the first of the three
test("the order's own fields come from the first row of a group")
test("mapWooStatus maps the seven Woo slugs per the spec table")
test("mapWooStatus strips a wc- prefix and folds case")
  // "wc-COMPLETED" -> DELIVERED / PAID, recognised true
test("an unrecognised status becomes PENDING/UNPAID with recognised false")
test("sourceStatus always keeps the original string")
test("a total that does not reconcile sets reconcileNote and keeps the stated total")
test("a blank address imports as empty strings rather than failing the unit")
test("a missing email fails the unit")
test("a numbered-columns file parses order fields with zero items")
  // layout "numbered-columns", units[0].data.items.length === 0, no error
test("placedAt is parsed as UTC")
  // "2026-03-01 14:30:00" -> Date.UTC(2026, 2, 1, 14, 30)
```

- [ ] **Step 3: Run to verify failure**

Run: `npm run test:unit`
Expected: FAIL — module not found

- [ ] **Step 4: Implement both modules**

`ORDER_FIELDS` keys, in screen order: `sourceNumber` (required), `email` (required), `customerName`, `phone`, `address1`, `address2`, `city`, `state`, `postalCode`, `country`, `subtotal`, `shipping`, `discount`, `total` (required), `status`, `paymentMethod`, `placedAt`, `itemSku`, `itemName`, `itemQty`, `itemTotal`.

`suggestMapping` normalises both sides (lowercase, strip non-alphanumerics) and matches against a per-field list of known aliases; no fuzzy distance, because a wrong auto-match on a money column is worse than an unmatched one the user must fill in.

`paymentMethod` is written as `Imported (<their value>)`, or `Imported` when blank.

- [ ] **Step 5: Run to verify the tests pass**

Run: `npm run test:unit`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src/lib/import/mapping.ts src/lib/import/woo-orders.ts tests/unit/woo-orders.test.ts tests/fixtures/woo
git commit -m "feat(import): map and group an order export"
```

---

### Task 6: Remote image fetching with an SSRF guard

**Files:**
- Create: `src/lib/import/ip-guard.ts`
- Create: `src/lib/import/fetch-image.ts`
- Modify: `src/lib/uploads.ts`
- Create: `tests/unit/ip-guard.test.ts`

**Interfaces:**
- Consumes: `UploadBucket` from `src/lib/uploads.ts`.
- Produces: `isBlockedAddress(ip: string): boolean`, `fetchRemoteImage(url: string): Promise<Buffer>`, `class RemoteImageError extends Error`, and `saveImageBuffer(input: Buffer, bucket: UploadBucket): Promise<string>` exported from `uploads.ts`.

- [ ] **Step 1: Write the failing tests in `tests/unit/ip-guard.test.ts`**

```ts
test("blocks IPv4 loopback, private and link-local ranges")
  // 127.0.0.1, 10.0.0.1, 172.16.0.1, 192.168.1.1, 169.254.169.254, 0.0.0.0
test("blocks IPv4 carrier-grade NAT and multicast")
  // 100.64.0.1, 224.0.0.1
test("blocks IPv6 loopback, unique-local and link-local")
  // ::1, fc00::1, fe80::1
test("blocks IPv4-mapped IPv6 forms of a private address")
  // ::ffff:127.0.0.1, ::ffff:10.0.0.1
test("allows an ordinary public address")
  // 93.184.216.34, 2606:2800:220:1:248:1893:25c8:1946
```

- [ ] **Step 2: Run to verify failure**

Run: `npm run test:unit`
Expected: FAIL — module not found

- [ ] **Step 3: Implement `src/lib/import/ip-guard.ts`**

Pure, no DNS. Parse the literal and test it against the blocked ranges; unparseable input returns `true` (blocked), because an address we cannot classify is not one we should connect to.

- [ ] **Step 4: Run to verify the tests pass**

Run: `npm run test:unit`
Expected: PASS

- [ ] **Step 5: Extract `saveImageBuffer` in `src/lib/uploads.ts`**

Move the body of `saveUpload` after its `File` validation into `saveImageBuffer(input: Buffer, bucket: UploadBucket): Promise<string>`, and leave `saveUpload` as the `File` front door that validates size and type then delegates. One sharp re-encode path, not two. Keep `UploadError` as the thrown type.

- [ ] **Step 6: Implement `src/lib/import/fetch-image.ts`**

`import "server-only"`. For the given URL: refuse any protocol but `http:`/`https:`; resolve with `dns.promises.lookup(hostname, { all: true })` and refuse if **any** returned address is blocked; fetch with `redirect: "manual"` and follow at most 3 hops, **re-resolving and re-checking the host on every hop**; abort via `AbortSignal.timeout(15_000)`; stream the body and throw once it exceeds 8MB rather than buffering an unbounded response. Return the `Buffer`. Every refusal is a `RemoteImageError` with a message fit for the report column.

- [ ] **Step 7: Verify nothing regressed**

Run: `npm run typecheck && npm run lint && npm run test:unit`
Expected: all PASS

- [ ] **Step 8: Commit**

```bash
git add src/lib/import/ip-guard.ts src/lib/import/fetch-image.ts src/lib/uploads.ts tests/unit/ip-guard.test.ts
git commit -m "feat(import): fetch remote images without becoming an SSRF hole"
```

---

### Task 7: Batch bookkeeping — create, preview, claim, report, sweep

**Files:**
- Create: `src/lib/import/batches.ts`
- Modify: `src/app/admin/(shell)/actions.ts`
- Modify: `src/lib/cache-tags.ts`

**Interfaces:**
- Consumes: Tasks 1–5; `prisma`, `toCsv`/`withBom`, `readImportFile`, `deleteImportFile`.
- Produces:

```ts
export type PreviewSummary = {
  kind: "products" | "orders";
  totalUnits: number; failedUnits: number;
  productCount?: number; variableCount?: number; variationCount?: number; imageCount?: number;
  orderCount?: number; itemCount?: number; layout?: ItemLayout;
  droppedColumns: string[];
  problems: { rowNumber: number; sourceRef: string; message: string }[];  // first 50
};
export type ClaimedRow = { id: string; rowNumber: number; sourceRef: string };
export type ChunkProgress = {
  done: number; total: number; finished: boolean; status: string;
  created: number; updated: number; skipped: number; failed: number;
};

export async function createBatch(input: {
  kind: "products" | "orders"; filename: string; storagePath: string; startedById: string;
}): Promise<string>;
export async function previewBatch(batchId: string, mapping?: Record<string, string>): Promise<PreviewSummary>;
export async function claimRows(batchId: string, limit: number): Promise<ClaimedRow[]>;
export async function recordOutcome(
  rowId: string, outcome: RowOutcome, message: string | null, targetId: string | null,
): Promise<void>;
export async function alreadyImported(
  kind: "products" | "orders", sourceRef: string,
): Promise<{ targetId: string } | null>;
export async function batchReportCsv(batchId: string): Promise<string>;
export async function sweepImportFiles(olderThanDays: number): Promise<number>;
```

- [ ] **Step 1: Implement `previewBatch`**

Read the stored file, `parseCsv` it, dispatch to `parseWooProducts` or `parseWooOrders`, and **write one `ImportRow` per unit with `outcome: "PENDING"`** (units that already failed parsing are written as `FAILED` with their message, so they appear in the report without being retried). Set `totalRows`, `imageTotal`, `mapping`, `status: "PREVIEWED"`. Delete any rows from a previous preview of the same batch first, so re-previewing after changing the mapping is not additive.

A file whose header is neither a Woo product export nor mappable throws before any row is written, with a message naming what was expected.

- [ ] **Step 2: Implement `claimRows` as a conditional write**

Select up to `limit` ids where `outcome = "PENDING"`, then `updateMany({ where: { id: { in: ids }, outcome: "PENDING" }, data: { outcome: "CLAIMED", claimToken } })` with a fresh `randomUUID()`, then read back the rows carrying that token. The claim lives in the write, matching the pattern `claimOrderForMember` uses: two tabs claiming at once get disjoint sets, and the loser simply gets fewer rows.

- [ ] **Step 3: Implement `alreadyImported`, `recordOutcome`, `batchReportCsv`, `sweepImportFiles`**

`alreadyImported` looks for an `ImportRow` of the same kind with the same `sourceRef` and `outcome` in (`CREATED`, `UPDATED`) whose `targetId` still exists — a target deleted since is not a reason to skip.

`batchReportCsv` uses the existing `toCsv`/`withBom` with headers `Row, Reference, Outcome, Detail`.

`sweepImportFiles` deletes the **stored CSV only** for batches older than `olderThanDays`, nulls their `storagePath`, and **leaves every `ImportBatch` and `ImportRow` in place** — the ledger is what re-runnability rests on.

- [ ] **Step 4: Add `sweepImportFilesAction` to `src/app/admin/(shell)/actions.ts`**

`requireOwner()`, calls `sweepImportFiles(30)`, returns `succeeded(...)` naming the count. Beside the existing `sweepCartsAction`, in the same `ActionState` shape.

- [ ] **Step 5: Add an `imports` tag to `src/lib/cache-tags.ts`**

- [ ] **Step 6: Write the failing concurrency test in `tests/unit/claim-rows.test.ts`**

This one needs the database, so it runs under the e2e harness convention rather than `test:unit` — put it in `tests/import-e2e.mjs` (created fully in Task 12) as:

```
test: two concurrent claimRows calls for 10 pending rows return 10 distinct row ids in total
```

Add the file now with just this check so the behaviour is pinned where it is implemented.

- [ ] **Step 7: Verify**

Run: `npm run typecheck && npm run lint`
Expected: PASS

- [ ] **Step 8: Commit**

```bash
git add src/lib/import/batches.ts "src/app/admin/(shell)/actions.ts" src/lib/cache-tags.ts tests/import-e2e.mjs
git commit -m "feat(import): batch ledger, preview and chunk claiming"
```

---

### Task 8: Product commit runner

**Files:**
- Create: `src/lib/import/run-products.ts`
- Modify: `tests/import-e2e.mjs`

**Interfaces:**
- Consumes: Tasks 4 and 7; `uniqueProductSlug`, `uniqueCategorySlug`, `syncVariantsForProduct`, `syncProductRollup`, `TAGS`.
- Produces: `runProductChunk(batchId: string, limit?: number): Promise<ChunkProgress>` (default `limit` 25).

- [ ] **Step 1: Write the failing e2e checks in `tests/import-e2e.mjs`**

```
products-simple.csv imports 3 products, each with one variant labelled Default
a product with regular 500 and sale 399.50 has priceMinor 39950, compareAtMinor 50000
"Home goods > Audio" created one category named "Audio"
"Places\, People" created one category with the comma intact
a blank SKU produced a generated, unique SKU
imported products are DRAFT by default
products-variable.csv created options Size and Colour with 3 and 2 values
it created 6 variants, of which 2 are isActive false with stock 0
the pa_colour-blue variation landed its price on the Blue variant
the Green variation is a FAILED row naming the unmatched value
re-running the same batch imports nothing and skips 3 rows
a file row whose SKU already exists is SKIPPED when updateExisting is off
with updateExisting on, name and price are rewritten but the slug is unchanged
with updateExisting on, a variant that has a cart item still has it afterwards
minPriceMinor/maxPriceMinor/totalStock match the variants after import
```

- [ ] **Step 2: Run to verify failure**

Run: `npm run test:import` (script added in Task 12; until then invoke `node tests/import-e2e.mjs`)
Expected: FAIL

- [ ] **Step 3: Implement `runProductChunk`**

Per claimed row, re-read and re-parse the file once per chunk (not once per row) and pick out the matching unit by `sourceRef`. For each unit, inside one transaction:

1. `alreadyImported` → `SKIPPED`.
2. Look up an existing `ProductVariant` by any of the unit's SKUs. Found and `updateExisting` off → `SKIPPED` with a message naming the existing product. Found and on → update the fields the spec lists, **never the slug or images**, write onto SKU-matched variants only, and **do not call `syncVariantsForProduct`**.
3. Otherwise create: category by name (`uniqueCategorySlug`, created if absent), product with `uniqueProductSlug`, `status` from the batch options, `seoTitle` = name. Create `ProductOption`/`ProductOptionValue` rows, call `syncVariantsForProduct()`, then match each `WooVariantDraft` to a generated variant by its normalised option-value set and write price, compareAt, stock, lowStockAt and SKU. Generated variants with no matching draft get `isActive: false, stock: 0`.
4. `syncProductRollup()`, then `recordOutcome`.

A thrown error inside a row is caught, recorded as `FAILED` with its message, and does not stop the chunk. Update the batch counters and `status` (`RUNNING`, then `IMAGES` or `DONE`) and `updateTag(TAGS.products)` / `TAGS.categories` at the end of the chunk, not per row.

- [ ] **Step 4: Run to verify the checks pass**

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/import/run-products.ts tests/import-e2e.mjs
git commit -m "feat(import): commit products in resumable chunks"
```

---

### Task 9: Order commit runner, minted numbers, and the restock guard

**Files:**
- Create: `src/lib/import/run-orders.ts`
- Modify: `src/lib/orders.ts` (export `orderNumber`)
- Modify: `src/lib/orders-admin.ts` (restock guard)
- Modify: `tests/import-e2e.mjs`

**Interfaces:**
- Consumes: Tasks 5 and 7.
- Produces: `runOrderChunk(batchId: string, limit?: number): Promise<ChunkProgress>` (default `limit` 25); `orderNumber(now: Date): string` now exported from `src/lib/orders.ts`.

- [ ] **Step 1: Write the failing e2e checks in `tests/import-e2e.mjs`**

```
order 1001's three file rows became one order with three OrderItems
every imported order has a number matching /^ORD-\d{6}-[A-Z0-9]{6}$/
the Woo number is recorded on the order's imported OrderEvent
admin order search by the Woo number finds the order
every imported order has customerId null
an item whose SKU exists links variantId; an unknown SKU leaves it null
wc-completed imported as DELIVERED / PAID
awaiting-pickup imported as PENDING / UNPAID with the raw status on the event
a non-reconciling total kept the stated total and noted the difference
order 1002's blank address imported as empty strings
paymentMethod reads "Imported (<method>)"
placedAt matches the file date interpreted as UTC
importing orders did not change any variant's stock
cancelling an imported order does not increase stock
re-running the batch creates no second copy of order 1001
the order importer refuses to run before any product import has completed
```

- [ ] **Step 2: Run to verify failure**

Expected: FAIL

- [ ] **Step 3: Export `orderNumber` from `src/lib/orders.ts`**

Change `function orderNumber` to `export function orderNumber`, with a line on the comment saying the importer mints numbers through it so imported orders are indistinguishable in shape from real ones — which is what keeps `lookupOrderReceipt` and `claimOrderForMember` working for them.

- [ ] **Step 4: Implement `runOrderChunk`**

Per unit, in one transaction: mint `orderNumber(new Date())` (retrying on a unique-constraint collision exactly as `placeOrder` does), create the `Order` with `customerId: null` and the draft's snapshot fields, create one `OrderItem` per draft item (resolving `variantId` by SKU, leaving `null` when absent, and always writing the snapshot columns), and create one `OrderEvent` with `type: "imported"` whose message names the batch, the original Woo number, the original status string, and the reconciliation note when there is one. **No stock movement.**

Refuse to start when no `ImportBatch` of kind `products` has `status = "DONE"`, with a message saying products must be imported first for item matching to work.

- [ ] **Step 5: Add the restock guard in `src/lib/orders-admin.ts`**

In `cancelOrderAction`, before the stock increment, check for an `OrderEvent` of `type: "imported"` on that order and skip the increment when one exists, adding a line to the cancellation event saying stock was not returned because the order was imported. Comment it with the reason: the units were never decremented, so returning them would invent inventory.

- [ ] **Step 6: Run to verify the checks pass**

Expected: PASS

- [ ] **Step 7: Verify the existing harnesses still pass**

Run: `npm run test:admin && npm run test:store`
Expected: PASS — in particular the existing cancel-restocks-inventory check, which must be unaffected for non-imported orders.

- [ ] **Step 8: Commit**

```bash
git add src/lib/import/run-orders.ts src/lib/orders.ts src/lib/orders-admin.ts tests/import-e2e.mjs
git commit -m "feat(import): commit order history with minted order numbers"
```

---

### Task 10: Image pass runner

**Files:**
- Create: `src/lib/import/run-images.ts`
- Modify: `tests/import-e2e.mjs`

**Interfaces:**
- Consumes: Tasks 6, 7, 8.
- Produces: `runImageChunk(batchId: string, limit?: number): Promise<ChunkProgress>` (default `limit` 5).

- [ ] **Step 1: Write the failing e2e checks in `tests/import-e2e.mjs`**

```
a product's images became ProductImage rows in file order, first at position 0
a fetched image is a .webp on disk under storage/uploads/products
an image URL that 404s records a message and does not fail its product
an image URL pointing at 127.0.0.1 is refused with an SSRF message
the batch's imageDone and imageFailed counters add up to imageTotal
a batch that finished products and died mid-images resumes at the image pass
importImages off imports the products with no ProductImage rows
```

- [ ] **Step 2: Run to verify failure**

Expected: FAIL

- [ ] **Step 3: Implement `runImageChunk`**

Runs only for a batch whose `status` is `IMAGES`. Reads the image URLs for products this batch created (via `ImportRow.targetId`), fetches up to `limit` of them with `fetchRemoteImage`, passes each `Buffer` to `saveImageBuffer(buffer, "products")`, and creates the `ProductImage` row with `position` from the URL's index and `alt` from the product name. A `RemoteImageError` increments `imageFailed` and appends to that row's `message`; it never changes the row's `outcome`, because the product did import. Sets `status: "DONE"` and `finishedAt` when `imageDone + imageFailed === imageTotal`.

- [ ] **Step 4: Run to verify the checks pass**

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/import/run-images.ts tests/import-e2e.mjs
git commit -m "feat(import): fetch product images as a second, resumable pass"
```

---

### Task 11: The admin screens

**Files:**
- Create: `src/app/admin/import/upload/route.ts`
- Create: `src/app/admin/(shell)/import/page.tsx`
- Create: `src/app/admin/(shell)/import/actions.ts`
- Create: `src/app/admin/(shell)/import/upload-form.tsx`
- Create: `src/app/admin/(shell)/import/[id]/page.tsx`
- Create: `src/app/admin/(shell)/import/[id]/mapping-form.tsx`
- Create: `src/app/admin/(shell)/import/[id]/run-form.tsx`
- Create: `src/app/admin/(shell)/import/[id]/report/route.ts`
- Modify: `src/app/admin/(shell)/nav-shared.ts`
- Modify: `src/lib/validation.ts`

**Interfaces:**
- Consumes: every runner and `batches.ts`.
- Produces: `previewBatchAction`, `saveMappingAction`, `runChunkAction`, `cancelBatchAction` — all `(previous: ActionState, formData: FormData) => Promise<ActionState>`; `runChunkAction` additionally returns the `ChunkProgress` fields on the state so the client can loop.

- [ ] **Step 1: Add `/admin/import` to `ADMIN_NAV`**

Label `Import`, between `Pages` and `Appearance`.

- [ ] **Step 2: Implement the upload route handler**

`POST /admin/import/upload`. `requireOwner()`, read the `File` from `formData`, `saveImportFile`, `createBatch`, `redirect` to `/admin/import/<id>`. A route handler and not a Server Action **because action bodies are capped at 1MB and these files are up to 25MB** — say so in a comment. An `ImportStorageError` renders back on `/admin/import` via a `?error=` code, in the style of the existing `?expired` handshake.

- [ ] **Step 3: Implement `/admin/import` (the index)**

The upload form with a `kind` choice (products / orders), the import options, and a short "How to export from WooCommerce" panel naming *Products → Export* for products and saying plainly that order exports need a plugin. Below it, the batch history with status, counts and a link to each.

- [ ] **Step 4: Implement `/admin/import/[id]` as the preview, mapping, progress and report screen**

One route that renders according to `status`: `PENDING` → preview button (or the mapping form first, when the batch is `orders` and has no mapping); `PREVIEWED` → the `PreviewSummary`, the options, and a Start button; `RUNNING`/`IMAGES` → the progress bar; `DONE`/`FAILED` → the counts and a Download report link. A Resume button appears on any batch with pending rows.

The progress loop is a client component that calls `runChunkAction` until `finished`, rendering a plain-text fallback with a Resume button for no-JS, consistent with the harness's JS-disabled assumption.

- [ ] **Step 5: Implement the report route**

`GET /admin/import/[id]/report` → `requireOwner()`, `batchReportCsv`, respond with `text/csv` and a `Content-Disposition` naming the batch, as the existing orders CSV export does.

- [ ] **Step 6: Add Zod schemas to `src/lib/validation.ts`**

`ImportOptionsSchema` (`updateExisting`, `importImages`, `defaultStatus` of `DRAFT`/`PUBLISHED`) and `ImportMappingSchema` (a record of field key to header, validated against `ORDER_FIELDS` keys and the batch's actual headers).

- [ ] **Step 7: Verify**

Run: `npm run typecheck && npm run lint && npm run build`
Expected: all PASS

- [ ] **Step 8: Commit**

```bash
git add "src/app/admin/(shell)/import" src/app/admin/import src/lib/validation.ts "src/app/admin/(shell)/nav-shared.ts"
git commit -m "feat(admin): an import screen for WooCommerce CSV files"
```

---

### Task 12: Harness wiring, docs, and the full-suite gate

**Files:**
- Modify: `tests/import-e2e.mjs`
- Modify: `package.json`
- Modify: `README.md`

**Interfaces:**
- Consumes: everything.
- Produces: `npm run test:import`.

- [ ] **Step 1: Add the script to `package.json`**

```json
"test:import": "node tests/import-e2e.mjs"
```

- [ ] **Step 2: Finish `tests/import-e2e.mjs`**

Bring it to the shape of `tests/admin-e2e.mjs`: `dotenv/config`, a mariadb connection, `check`/`checkTruthy`, admin login over HTTP, and the real forms replayed — including the UI-level checks the earlier tasks' database checks do not cover: a non-CSV upload refused, a garbage-header file refused with a readable message, and the report download returning `text/csv`. Clean up the rows, products, orders and `storage/imports` files it created, and restore anything it changed, the way the admin harness restores the live theme.

- [ ] **Step 3: Run the whole suite against `next dev`**

Run: `npm run test:unit && npm run test:import && npm run test:admin && npm run test:store`
Expected: all PASS, no regressions in the existing check counts.

- [ ] **Step 4: Run the whole suite against a production build**

Run: `npm run build && npm start` in one terminal, then the four test commands against it.
Expected: all PASS. Per the project's own note, a prod-port run needs `SITE_URL` set to match or the canonical checks fail.

- [ ] **Step 5: Document it in `README.md`**

An "Importing from WooCommerce" section: the export steps on the WordPress side, the 25MB cap, that products must be imported before orders, that imported orders get new order numbers with the old ones kept as a searchable reference, and that images are fetched from the old site so it should still be online.

- [ ] **Step 6: Commit**

```bash
git add tests/import-e2e.mjs package.json README.md
git commit -m "test(import): end-to-end harness for the WooCommerce import"
```

---

## Self-Review Notes

**Spec coverage.** Every section maps to a task: data model → 2; upload/storage → 3, 11; parse and detect → 1, 4, 5; mapping screen → 5, 11; preview → 7, 11; chunked commit → 8, 9; report → 7, 11; ordering and the image pass → 9, 10; product mapping table → 4, 8; existing products → 8; variable products and missing combinations → 4, 8; order mapping and decisions → 5, 9; customers (guest orders, no import) → 9; image safety → 6, 10; testing → every task, gathered in 12.

**Deliberate additions beyond the spec.** `ImportRow.claimToken` (Task 2) and the `test:unit` script with `node:test` (Task 1) — the spec implies both without naming them. The spec's model block should be read as amended by Task 2.

**Known interface names, used consistently:** `ParsedUnit`, `WooProductDraft`, `WooVariantDraft`, `WooOrderDraft`, `WooOrderItemDraft`, `ItemLayout`, `PreviewSummary`, `ClaimedRow`, `ChunkProgress`, `RowOutcome`, `runProductChunk`, `runOrderChunk`, `runImageChunk`, `saveImageBuffer`, `fetchRemoteImage`, `isBlockedAddress`, `orderNumber`.
