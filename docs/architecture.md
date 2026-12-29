# Architecture notes

## Print Pixel: what differs from the base store

Everything below this section was written for the general-purpose store this
project started from. It still describes the machinery (caching, money, stock,
checkout, admin), but these parts were changed for print ordering and win over
any older paragraph that disagrees:

- **Every product is a print job.** `Product.mockup` names a drawing in
  `src/lib/mockups.ts`, `PrintArea` rows say where artwork may go on each side
  (rectangles on a 1000 x 1000 canvas), and `Product.minOrderQty` is the
  smallest quantity a line may hold. `src/components/store/mockup-view.tsx`
  draws a product with its artwork in place, and the product page, cart,
  receipt, account, admin order and packing slip all use it. A product is
  either a vector drawing or a photograph on transparency
  (`public/brand/mockups/<mockup>-<side>.webp`: the T-shirt, polo shirt,
  hoodie, cap, mug, bottle and pen). The file with no colour in its name is
  the product in white: it is tinted to the variant's colour and multiplied
  over the artwork, so the ink follows the folds. A colour photographed in
  its own right (`<mockup>-navy-<side>.webp`, `-black-`) is shown as it is,
  and its folds shade only the print. `SHOTS` in `mockups/drawings.tsx`
  lists every photograph with where it sits on the canvas and its gain; a
  new one is cut to its outline, listed there, and the mockup's default
  rectangles in `lib/mockups.ts` checked against it. The bottle and the pen
  were supplied only in black, so their pale files were generated from the
  black ones. The pen is a close-up of its barrel, tip to clip, because a
  whole pen is too thin to show a print, and its mockup names a `band`: the
  strip of the canvas it lies in, which the product page shows across the
  whole column where other products get a square. On the product page a front-and-back product flips; any other
  shows the side being worked on, with a button for each (the cap has
  three). The drawings the photographs replaced, and the turning cylinder
  the mug and bottle used to be, are kept in `docs/drawn-mockups-backup/`.
- **Artwork.** `src/lib/artwork.ts` keeps the shopper's original file under
  `storage/originals/` (never served publicly) and a WebP preview under
  `/media/artwork/`. PNG, JPEG or WebP, 15 MB a file. Staff download the
  original from the admin order page
  (`src/app/admin/orders/[number]/artwork/[printId]/route.ts`).
- **Cart lines.** `CartItemPrint` joins a line to an artwork and a print area;
  a line carries `notes`. Lines with artwork never merge, so
  `@@unique([cartId, variantId])` is gone and the quote fingerprint includes
  the line id. One print per side; a customisable product needs at least one.
- **Orders.** `OrderItemPrint` is a snapshot (side, placement, rectangle,
  preview), so an order still reads correctly after the product's print areas
  are edited or removed.
- **The add-to-cart form contract** (`src/components/store/customizer/` renders
  it, `src/app/(store)/cart/actions.ts` reads it): `variantId`, `qty`, `notes`,
  `art.<side>` (file) and `area.<side>` (PrintArea id).
- **Cart and account actions call `refresh()`**, so the page re-renders with
  the new figures after a quantity change.
- **The home page is coded, not composed.** `src/app/(store)/page.tsx` and
  `src/components/store/home/` replace the hero-slide composer; the
  `/admin/home` screens, `HeroSlide` and `src/lib/home.ts` are unlinked
  leftovers. The storefront is always dark (styles in `src/app/brand.css`,
  scoped under `.pp`); the light/dark theme switch was removed.
- **The admin has its own look**, in `src/app/admin/admin.css`, scoped under
  `.adm` (the shell layout and the sign-in page). The screens are still the
  base project's, written in Tailwind's zinc scale with `dark:` twins: the
  stylesheet turns the dark twins on for good (the `dark` custom variant in
  `globals.css`), restates the zinc and status scales as the press palette,
  and restyles headings, tables and the `ui-*` form primitives. Each group of
  the menu is one ink (`ink` in `nav-shared.ts`), and `:has()` passes the
  current screen's ink to the page as `--plate`. The packing slips are outside
  `.adm` and stay black on white.
- **CMS pages hold sanitised HTML**, edited with the same rich text field as a
  product description.
- **Limits.** Defaults are 10,000 units a line and 50,000 an order, and
  `orderLimitMessage` refuses any order whose total would not fit the 32-bit
  money columns (`MAX_STORABLE_MINOR`).

## Stack as actually installed

| Thing | Version | Notes |
|---|---|---|
| Next.js | 16.4.3 | App Router, Turbopack, `cacheComponents: true`, `partialPrefetching: true` |
| React | 19.3.0 | |
| Tailwind | 4 | via `@tailwindcss/turbopack` |
| Prisma | 7.10.1 | `prisma-client` generator, **driver adapter required** |
| MySQL driver | `@prisma/adapter-mariadb` + `mariadb` | the official MySQL/MariaDB adapter for Prisma 7 |

## Prisma 7 differences that bite

Prisma 7 is not Prisma 6. Three things changed that break every older tutorial:

1. **The datasource URL is not in `schema.prisma`.** It lives in `prisma.config.ts`
   at the repo root, along with the schema path, migrations path and seed command.
   `url`/`directUrl`/`shadowDatabaseUrl` in the datasource block are deprecated.
2. **A driver adapter is mandatory.** `new PrismaClient()` with no adapter throws.
   We build `PrismaMariaDb` from discrete `DATABASE_HOST`/`USER`/`PASSWORD`/`NAME`
   env vars in `src/lib/prisma.ts`. The CLI separately reads `DATABASE_URL`, so both
   must describe the same database.
3. **The client is generated into the source tree**, not `node_modules`. Ours lands in
   `src/generated/prisma` (gitignored) and is imported as `@/generated/prisma/client`.
   Run `npm run db:generate` after any schema change.

Also: seeding is no longer automatic on `migrate dev`. Run `npm run db:seed` explicitly.

## Cache Components: the rule that shapes every page

`cacheComponents: true` means **any uncached async data access or runtime API read
that is not inside a `<Suspense>` boundary is a build-blocking error.** Not a warning.
A route must be able to produce a static shell.

The three legal moves, per access:

- `'use cache'` + `cacheLife(...)` + `cacheTag(...)` — the result joins the static
  shell. For catalog data that everyone sees the same way.
- Wrap in `<Suspense fallback={...}>` — the fallback ships in the shell, the content
  streams at request time. For anything per-request.
- `export const instant = false` — escape hatch, lets the route block. Last resort.

### How that maps onto this store

| Surface | Strategy |
|---|---|
| Home, listing, category, PDP, CMS pages | `'use cache'` + `cacheTag('products')` / `cacheTag('product:<slug>')` etc., long `cacheLife`, invalidated on admin write |
| Cart page, cart badge in header | reads the cart cookie → `<Suspense>`, never cached on the server |
| Checkout | per-request, `<Suspense>` |
| Admin (all of it) | session cookie read → `'use cache: private'` for the session itself, `<Suspense>` around authenticated UI |

Hard constraints to remember:

- A plain `'use cache'` function **cannot** call `cookies()` or `headers()` — it throws.
  Read the request outside and pass the value in, or use `'use cache: private'`
  (browser-only cache, never stored server-side).
- Keep session reads **out of layout top level**. An `await` on the session at the top of
  a layout holds `{children}` behind it and kills the shell for the whole segment.
- Cache keys and `cacheTag` values are stored **in plain text**. Tag on ids, never on
  emails, tokens or passwords.
- In Server Actions use `updateTag()` (immediate, read-your-own-writes) — that is what the
  admin wants after saving a product. Use `revalidateTag()` (stale-while-revalidate) from
  route handlers or where a short delay is fine.
- Every Server Action is reachable by direct POST. Re-verify the admin session **inside
  every action**, not just in the UI that renders the form.

Framework docs for this exact version are bundled at `node_modules/next/dist/docs/`.
Read those, not the public web — the public docs may describe a different version.

## Money

Every monetary value is an **integer count of minor units** (paise/cents) in a plain
`Int` column. No floats, no `Decimal`. All conversion and formatting goes through
`src/lib/money.ts`. This also keeps Prisma results serialisable, which `'use cache'`
requires (a `Decimal` instance would not survive the cache boundary).

## Variants

Every product has at least one `ProductVariant`. A product with no options still gets one
variant labelled `Default`, so cart, checkout, stock and order items have exactly one
shape to deal with. Price and stock live on the **variant**, never the product.

`Product.minPriceMinor` / `maxPriceMinor` / `totalStock` are denormalised from the variants
so listing pages can sort and filter by price and show "Sold out" without aggregating.
Anything that mutates variants must recompute them.

## Images and media

Admin uploads are written to `storage/uploads/` -- **outside `public/`** -- and served by the
`/media/[...path]` route handler. Seeded placeholders live in `storage/uploads/seed`
and go through the same route, so there is exactly one media path.

Why not `public/`? That directory is for build-time static assets. Writing to it at
runtime assumes a writable, single-instance filesystem, and it puts uploaded files inside
the tree the dev server watches. The route handler also lets us set `Cache-Control`
explicitly (filenames are UUIDs and never reused, so responses are immutable) and send
`nosniff` plus a locked-down CSP, which matters because an SVG served from our own origin
could otherwise run script in the page's context.

`src/lib/uploads.ts` is the only module that touches storage. Moving to S3/R2 means
rewriting its two functions and the `/media` route, and nothing else.

Uploads are re-encoded to WebP via sharp at a maximum of 1600px. Re-encoding is a safety
measure as much as an optimisation: what lands on disk is the output of an image decoder,
not bytes the uploader chose. Only JPEG/PNG/WebP/AVIF are accepted -- never SVG.

> Note for anyone writing tests against this: libvips (inside sharp) caches open file
> handles. If a test process opens an uploaded file with sharp, Windows will refuse the
> server's attempt to delete it (`EBUSY`) and it looks exactly like an application bug.
> Call `sharp.cache(false)` in the test.

## Variants: how the matrix is kept in step

`syncVariantsForProduct()` is the single source of truth. Call it after any change to a
product's options or option values. It creates the combinations that are missing, deletes
the ones that no longer exist, and rewrites every label.

The non-obvious case is **removing an option**. Deleting an option cascades its
`ProductOptionValue` rows, which removes that axis from every variant's links -- so
"S / Red" and "S / Blue" both end up keyed on just "S". Two existing variants then
collapse onto one desired combination. The sync therefore indexes *every* candidate per
key, claims one per combination (preferring the one holding the most stock), and deletes
whatever is left unclaimed. Keying by a single variant per combination silently leaves
orphans with stale labels.

Deleting a variant is safe even when it has been ordered: `OrderItem` keeps its own
name/SKU/price snapshot and its `variantId` is `ON DELETE SET NULL`.

## Gotcha: usePathname is URL data

`usePathname()` in a Client Component counts as URL data, so reading it outside a
`<Suspense>` boundary is a build error under Cache Components -- and because the admin
sidebar lives in a layout, that one hook broke prerendering for *every* admin route.

The fix pattern: keep the links themselves static in the shell, and put only the part that
depends on the URL behind a boundary whose fallback renders the same markup without the
active state. See `src/app/admin/(shell)/layout.tsx` and `nav-items.tsx`.

## Known upstream issue: cookies invariant on early-returning actions

In `next dev` only, a Server Action that returns **without** calling
`revalidateTag()`/`updateTag()` -- i.e. our validation-failure paths, which
return an `ActionState` with field errors -- makes the post-action re-render log:

```
Invariant: Received an underlying cookies object that does not match either
`cookies` or `mutableCookies`. This is a bug in Next.js.
```

Two lines per failed submission (one per `cookies()` reader still on the tree:
the page guard and the sidebar identity). It is upstream, dev-only, and benign.

`node_modules/next/dist/server/request/cookies.js`, the `'request'` branch:

- `areCookiesMutableInCurrentPhase(store)` is just `store.phase === 'action'`.
  During the re-render that follows an action it is still `'action'`, so Next
  assigns `underlyingCookies = store.userspaceMutableCookies`.
- The dev-only `makeUntrackedCookiesWithDevWarnings` then compares that against
  `store.mutableCookies` and `store.cookies`. `userspaceMutableCookies` is a
  *third* object (built by `createCookiesWithMutableAccessCheck`), so neither
  comparison can match and it throws.
- The production branch below it has the same mismatch but falls through to
  `asyncApiPromises.cookies` instead of throwing.

Why not every action: `revalidateTag`/`updateTag` moves the store out of the
`'action'` phase, so an action that invalidates something takes the immutable
branch and matches. That is most admin writes -- but not all of them. Anything
that mutates only uncached state logs it on the success path too: adding to the
cart (`CartBadge` -> `getCartCount` -> `readToken`) and every order status move
(`OrderBody` -> `requireAdmin`), because carts and the order screens are
uncached by design and have no tag to invalidate. A full dev run of the three
harnesses logs it dozens of times and passes 588/588.

Verified rather than assumed: a production build (`next start`) runs the same
submissions with **0** occurrences, and all three harnesses pass against it
(339 + 233 + 16). The response is correct in dev too -- status 200, field errors
rendered, sidebar intact -- so there is nothing to work around in app code.
Reading cookies in the render is required: `requireAdmin()` is the authorization
boundary and `proxy.ts` deliberately is not.

Re-test after a Next upgrade: submit any admin form with invalid input and grep
the dev log for `InvariantError`.

## The storefront (phase 4)

Routes live in the `(store)` route group so they share a header/footer layout
while `/admin` keeps the bare root layout.

| Route               | Rendering | Notes                                      |
| ------------------- | --------- | ------------------------------------------ |
| `/`                 | partial   | composed from /admin/home; see below       |
| `/products`         | partial   | shell + streamed grid; filters are a GET form |
| `/category/[slug]`  | partial   | header streams, then the filtered grid     |
| `/products/[slug]`  | partial   | gallery, variant picker, availability      |
| `/p/[slug]`         | partial   | CMS pages, rendered as text not HTML       |
| `/sale`             | partial   | everything with a real compare-at price    |
| `/cart`             | partial   | shell + streamed cart; `noindex`           |
| `/checkout`         | partial   | delivery form + live summary; `noindex`    |
| `/order/[number]`   | partial   | receipt; `noindex, nofollow`               |
| `/order/lookup`     | partial   | find a receipt again; `noindex, nofollow`  |
| `/sitemap.xml`      | static    | published URLs only, tagged                |
| `/robots.txt`       | static    | disallows `/admin` and the per-visitor pages |

`lib/catalog.ts` is the only place the storefront touches the database. Every
function there is a Cache Function tagged with the same tags the admin
mutations invalidate, which is what makes an edit in `/admin` appear on the
storefront immediately. `tests/store-e2e.mjs` section 7 exists to hold that
wiring in place: it renames a product through the real admin form and asserts
the product page, the featured grid and search all show it at once. Neither
side can be tested alone -- the bug it catches lives in between them.

### Freshness beat the 404 status, deliberately

A draft or deleted slug answers **200** in `next start`, with Next's
`<meta name="robots" content="noindex">` and the not-found UI. Under
`next dev` the same URL answers a real 404.

This was measured, not assumed. Three arrangements were tried:

1. **Lookup inside `<Suspense>`** (what ships): content always fresh, soft 404.
2. **Lookup above the boundary + `generateStaticParams`**: real 404 from the
   second request, but the name, price and stock freeze into build-time HTML
   that tag invalidation never reaches -- an admin rename was still missing
   after 80 seconds and ~30 requests. Unusable for a shop.
3. **`connection()` + `instant = false`** to force a blocking render: no
   improvement, because the prerendered *layout* shell is flushed before the
   page component runs, so the 200 is already committed. Only making the whole
   `(store)` subtree blocking would change it.

A stale price is a business problem; the status code on a URL that does not
exist is cosmetic, and `noindex` already keeps it out of search results. If a
hard status is ever needed, the documented route is a slug check in `proxy.ts`,
which runs before the response starts.

### Variant selection has no JavaScript

Each option value is a link to `?v=<variantId>`. The server resolves it, prices
it and reports its stock, so a selection is a shareable URL, crawlable, and
works with scripts off -- and the server that has to price the variant can see
which one is selected. A combination that was never built renders struck
through instead of as a dead link; one that exists but is out of stock is
labelled. `?v=` pointing at nothing falls back to the first sellable variant
rather than erroring.

Filtering, sorting and paging are likewise a plain `<form method="get">` and
plain links, so each filter combination is a cacheable URL rather than client
state. Search params are normalised to a closed set in `lib/catalog-params.ts`
before they reach a cache key, so `?sort=<anything>` cannot mint unbounded
cache entries.

### Images

`next.config.ts` sets `images.localPatterns` to `/media/**` with `search: ""`.
Without it the optimizer would resize any same-origin path it was pointed at,
and an unrestricted query string would let anyone mint cache entries from one
image.

## The home page is composed, not coded

Everything on `/` is switched on or off at `/admin/home`, in this order: hero
slider, category icons, featured products, split image/text block, latest
offers, testimonials. `lib/home.ts` reads the composition; the page renders a
section only when it is enabled **and** has something to show, so a heading
never sits above an empty row.

Toggles live in the same `Setting` key/value table as the store settings, under
a `home.` prefix, and are stored as **JSON booleans** rather than as the
presence or absence of a row. That is what lets an admin turn a section off
without losing its copy: `false` and "never configured" are different states,
and `readBoolean` can tell them apart.

`saveSectionsAction` iterates `HOME_SECTIONS`, not the submitted form. An
unchecked checkbox sends nothing at all, so reading from the form would make
"off" indistinguishable from "leave as it was" and no section could ever be
switched off without JavaScript.

### Categories are not in the nav

The top nav is a fixed five: Home, Shop, Sale, About us, Contact us. Categories
appear as the icon row on the home page and as filters in the shop. A nav that
grows an item whenever someone adds a category stops being navigation, and the
category list is already reachable from both places that matter.

### CTA targets are internal-only

Hero slides and the promo block let an admin type a link target. `internalHref`
in `lib/validation.ts` accepts a path on this site and nothing else -- in
particular it rejects `//evil.example`, which a naive "starts with `/`" check
waves through and a browser reads as another host. Without that, the home page
would be a redirector someone else controls: a phishing link under the shop's
own domain. The admin harness asserts both the absolute and the
protocol-relative form are refused and that nothing is written.

### Reviews, and the rating on a card

`Review` rows are invisible until an admin approves them at `/admin/reviews`;
an open review box on a public shop is a spam funnel, and the seed ships one
spam review so the queue is never empty on a fresh install. Approved reviews
show on the product page and feed the auto-scrolling testimonial row on the
home page.

`Product.ratingSum` / `ratingCount` are denormalised so a listing card can show
stars without joining reviews. `syncProductRating` does a **full recount** from
the approved rows rather than adjusting the stored numbers, because an
increment is only correct if every past write was -- one missed moderation step
would skew the average permanently. The harness asserts the stored pair matches
a `SUM`/`COUNT` over the reviews after each moderation.

### 3D and motion are CSS only

Perspective transforms, card tilt, parallax depth, scroll reveal and the
testimonial marquee are CSS; there is no WebGL and no animation library. The
scroll reveal is the only piece that needs JavaScript, and `globals.css` keys
it off a `no-js` class that an inline `<head>` script removes, so with scripting
off the content is simply visible instead of waiting for an
IntersectionObserver that will never run. A `prefers-reduced-motion` block
disables every animation, and the hero slider never autoplays under it.

## Uploads are bucketed

`lib/uploads.ts` resizes into one of four named buckets -- `products` (1600px),
`hero` (2400px), `categories` (512px), `promo` (1600px) -- stored under
`storage/uploads/<bucket>/` outside `public/` and served through
`/media/[...path]`. The bucket set is closed deliberately: the name becomes a
filesystem path, so it must not be caller-supplied.

Deleting a row deletes its file. That was missing for category icons, which
left an orphan nothing could ever reach or clear; `deleteCategoryAction` now
removes the icon too. `deleteUploadedImage` also retries briefly on
`EBUSY`/`EPERM`, which on Windows is what an antivirus scanner holding the file
open looks like -- without the retry a transient lock becomes a permanent leak.

## Gotcha: do not find a row's form by document position

The admin harness used to locate a row's button by searching the HTML for the
row's text and taking the next `<form>`. That is wrong, and it silently deleted
the wrong hero slide: in the streamed response the rows' markup and their forms
do not arrive in the same order, so "the first form after this headline" can
belong to the first row on the screen. (Stripping the inline RSC payload does
not fix it -- the ordering gap is in the markup itself.)

Forms are now found by the accessible name of the button inside them
(`aria-label="Delete slide E2E Slide"`). Giving those buttons names was worth
doing anyway: three buttons reading "Delete" down a list tell a screen-reader
user nothing about which row they are on.

## The cart (phase 5)

There are no customer accounts, so a cart is a row in MySQL keyed by an opaque
token in an httpOnly cookie. The token is 192 bits of CSPRNG output and is the
only credential the cart has, which is why `lib/cart.ts` scopes every mutation
by `cartId` *and* the row id: a line id lifted from another visitor's page must
find nothing. `tests/store-e2e.mjs` section 12 proves it by replaying one
shopper's own rendered quantity and remove forms with a second shopper's
cookie, then asserting the first shopper's line is still there at the quantity
they set.

`CartItem` stores a quantity and nothing else. Price is read live from the
variant on every render and only frozen into `OrderItem` at order time, so a
price an admin corrects is never charged from a basket that has been open for a
week.

### Stock is checked where the click happens, not where the page was built

The stock on a product page came out of a Cache Function and can be minutes
old. `addToCart` therefore re-reads the variant uncached at submit time and is
the only thing that decides whether something is addable: active variant,
published product, stock above zero, quantity capped at
`min(stock, MAX_QTY_PER_LINE)`. The harness drives exactly that race -- it sets
stock to 0 in the database, submits the add form from the still-cached page, and
asserts the refusal.

Quantities are also reconciled on every render of `/cart`, not only at
checkout. A line is reported as `reduced`, `sold-out` or `gone` (variant
deactivated, or product withdrawn from the storefront), only `sellableQty`
reaches the subtotal, and the page says what to do about it. Those lines are
deliberately **not** deleted: a basket that quietly empties itself looks like a
bug, and whether to wait or drop the item is the shopper's call. Checkout will
gate on `cart.hasIssues`.

### The badge costs every storefront route its fully-static HTML

The header's cart count reads a cookie, and the header lives in the shared
`(store)` layout, so this one number is per-visitor on every storefront page.
It renders inside its own `<Suspense>` boundary: the shell still prerenders and
only the badge streams in. `/` and `/sale` moved from `○ Static` to
`◐ Partial Prerender` when the badge landed -- that is the cost, and it is the
right one. Rendering the count in the browser instead would keep the HTML fully
static but put the cart behind JavaScript, which nothing else in this storefront
is.

Reading it above that boundary would opt every storefront route out of
prerendering altogether.

### `await connection()` is load-bearing, and the reason is in the driver

Both cart read paths open with `await connection()`. Reading a cookie is not
enough on its own: the prerender keeps going into the database, and the MariaDB
pool calls `Date.now()` while validating the connection it hands out. That is
an unstable value in a prerender, and Next reports it as an error on *every*
storefront route, because the badge is in the shared layout:

```
Error: Route "/": Next.js encountered the unstable value `Date.now()`
while prerendering.
```

Every other query in this app sits inside a Cache Function, where that is
allowed. The cart is the one that does not, so it has to say so explicitly.
This only shows up against `next start` -- another reason the harnesses are run
against a production build and not just `next dev`.

### Forms, and what works with scripting off

Add-to-cart and the per-line quantity field are client components around
`useActionState`, so they report back through the POST response when scripting
is off and give a pending state when it is on. Remove and Empty cart are plain
Server Action forms with no state: when they work the row disappears, which is
the feedback.

A form per line, not one form for the whole cart. Without JavaScript a single
form would need a submit button per row anyway, and one "Update cart" button
that silently ignores the other rows is worse than a row that saves itself. The
quantity input is keyed on the server's quantity (`key={qty}`) so a clamp is
visible: the action caps 50 at the 3 in stock, and an uncontrolled input would
otherwise keep showing 50 next to a line that now says 3.

Known limitation: nothing prunes abandoned carts yet. A `Cart` row and its
items live until the database is reset. That is a scheduled-cleanup job, which
this app has no scheduler for; it is noted here rather than half-built.

## Checkout and the order (phase 6)

Payment is cash on delivery, so there is no gateway and no payment step to
fail. Checkout is one screen; the order is created `PENDING` / `UNPAID` /
`COD` and the courier settles it. That makes stock the only scarce thing in the
flow, and the only thing that can go wrong between the cart and the order.

### The form carries the price, and the price is confirmed

The checkout form carries the quote it was rendered with: the shipping, the
total, and a fingerprint of every line (`variantId:qty:unitPriceMinor`, joined
with `|`). `placeOrder()` rebuilds that quote from the cart cookie and the
database and compares the two.

The distinction that makes this safe is that the quote is **compared, never
read**. Every figure written to the order still comes from the database, so a
tampered total cannot lower a price -- it can only stop matching, and then the
order is refused with the real figures on screen. What it buys is the opposite
guarantee: nobody is ever charged a number they did not see. If an admin
reprices something, or another tab changes the basket, the shopper gets "the
price changed, here is what it costs now" instead of a silent charge at the new
price.

Two harness checks hold the two halves of that:

- the real form submitted with `quotedTotalMinor=1` places no order and takes
  no stock, and neither does one with a rewritten `quotedLines`;
- the same form with `subtotalMinor=1`, `discountMinor=9999`, `qty=99`,
  `status=DELIVERED` and `paymentStatus=PAID` bolted on -- fields the action
  does not read at all -- stores the cart's totals, the cart's quantity, no
  discount, `PENDING` and `UNPAID`.

Order items are snapshots -- name, variant label, SKU, unit price, image --
not references. Editing or deleting a product later must not rewrite what
somebody was charged. `OrderItem.variantId` is `ON DELETE SET NULL` for the
same reason.

### Overselling: lock the rows, then check them

`claimStock()` does two things inside the order transaction, in this order:

```sql
SELECT v.id, v.stock, v.isActive, p.trackInventory, p.maxPerOrder
  FROM ProductVariant v JOIN Product p ON p.id = v.productId
 WHERE v.id IN (?, ?, ...) ORDER BY v.id
   FOR UPDATE
```

1. every variant in the basket is locked, in one statement, **ordered by id**;
2. with the rows held, each line is checked against what is actually there and
   the shopper is told exactly which item is short and by how much.

The lock is what makes the check safe. Reading stock and then writing it on an
unlocked row is the classic oversell, and no amount of validation beforehand
fixes it; with the rows held for the rest of the transaction, a second checkout
cannot slip between the read and the write. Sorting by id gives every checkout
the same lock order, which is what stops two overlapping orders deadlocking
each other.

The decrement still carries `stock >= qty` in its `WHERE`:

```ts
tx.productVariant.updateMany({
  where: { id, stock: { gte: qty } },
  data: { stock: { decrement: qty } },
})
```

With the row locked that condition cannot legitimately fail, which is exactly
why it stays: if it ever does, the lock assumption is wrong, `count` comes back
`0` and the transaction aborts rather than quietly writing a negative stock.

An earlier version relied on that conditional UPDATE alone. It was race-safe,
but it could only say "something sold out" -- it had no idea what was left --
and it had nowhere to apply a per-product order limit. The explicit check is
what produces "only 2 left, and your cart asks for 3", and it is where
`lineCeiling()` is enforced for a second time.

A product with `trackInventory` off skips both the check and the decrement: it
has nothing to run out of, and its variants' stock numbers are left exactly as
the admin set them.

Emptying the cart is part of the same transaction. A cart that survived a
successful order would be ordered twice. So is `syncProductRollup`, because the
listings read `totalStock` from `Product` rather than aggregating.

There are three gates in front of a basket that cannot ship: the cart page
hides the checkout button, the checkout page renders a panel instead of the
form, and `placeOrder()` refuses it. Only the third one matters -- the harness
replays a form captured before stock fell and asserts no order appears.

### Receipt access: a signed cookie, or proof

There are no customer accounts, so access to a receipt rests on two things.

**The cookie.** The browser that placed the order gets a signed JWT listing its
order numbers. The signature is the whole point: a plain cookie is
attacker-controlled, so anyone could type a stranger's number into it and read
their name, address and phone number. The harness forges both an unsigned
cookie and one with a broken signature and asserts neither grants access.

**Or proof, at `/order/lookup`.** The order number *and* the email or phone on
the order. Getting both right grants the same cookie. The number alone is not
proof -- it travels in emails, screenshots and chat threads -- and the page it
opens holds an address.

That second route is why `lib/rate-limit.ts` exists. "The number and a contact"
is a guessing oracle unless guessing is slow, so lookups are limited to eight
attempts per ten minutes per address (a fixed window in process memory; honest
about not surviving a restart or spanning instances, which for a single-node
shop is the whole threat model). The refusal is worded identically for a wrong
contact, a wrong number and a malformed one, so the form cannot be used to find
out which order numbers are real -- and `getOrderReceipt()` still returns null
for both "no such order" and "not yours". Order numbers themselves are
`ORD-YYMMDD-` plus six characters from an alphabet with no I/O/0/1: readable
over the phone, and random enough not to be walked.

The harness drives all of it from a second browser with no cookie: the wrong
contact grants nothing, the right email (in any case) opens the receipt, the
phone number works too, an order number nobody placed is refused in the same
words, and a ninth guess from one address is cut off rather than answered. Each
test visitor sends its own `x-forwarded-for` so the limiter buckets them
separately -- otherwise one block would starve the rest of the run.

### Stock invalidation closes the loop

The order action calls `updateTag(TAGS.products)` and `updateTag` for each
product slug it touched. Without that, a product whose last unit just sold
keeps advertising itself until the `cacheLife` window lapses, because the
listings and the product page are cached reads. The harness buys out a
single-variant product and asserts the product page then says "Sold out" and
offers no add-to-cart form -- which only passes if the tag invalidation
reached it -- then restocks through the real admin form so the cache is left
correct rather than stale behind the test.

### SESSION_SECRET has one reader

`lib/signing.ts` is the only place `SESSION_SECRET` is read. Two things are
signed with it, the admin session and the receipt cookie, and a duplicated
length check would eventually drift between them.

## Stock flags and order limits

Four knobs decide how much of a thing one visitor can buy, and whether the
thing runs out at all. `lib/limits.ts` owns the arithmetic; the product page's
quantity input, the cart, the checkout gate and `placeOrder()` all derive their
ceilings from it, so the number a shopper is offered is the number the order
will accept.

| Knob | Where | Default | Means |
| ---- | ----- | ------- | ----- |
| `Product.trackInventory` | the product | on | off = made to order: never sells out, nothing decremented |
| `Product.maxPerOrder` | the product | 0 | units of this product in one order; 0 = no product rule |
| `limits.maxUnitsPerLine` | Setting | 20 | units of one variant in one line |
| `limits.maxUnitsPerOrder` | Setting | 50 | units across the whole order |
| `limits.maxOrderTotalMinor` | Setting | 0 | ceiling on an order's value; 0 = off |

The two product flags are edited in `/admin/products/[id]`. The three settings
have no screen yet -- they are seeded rows, and the settings editor is phase 8.

### The limits are read uncached, on purpose

Everything else in `Setting` is read through `getSettings()`, which is a Cache
Function. The limits are not: `getOrderLimits()` queries the three rows
directly on every cart, checkout and add-to-cart.

They are a safety control. When a shop lowers one because something is being
scalped, or raises the cash ceiling for a known customer, it has to bite on the
next request rather than when a `cacheLife` window lapses. The cost is three
rows by primary key, on a path that is already uncached because it reads the
cart cookie. The harness leans on this directly: it raises
`limits.maxUnitsPerOrder` to 60, fills a basket with 60 units, lowers it back
to 50, and asserts that the next request closes checkout and that a form
captured while the basket was legal buys nothing.

### Why `maxOrderTotalMinor` exists at all

Payment is cash on delivery, so an order is the shop's risk until the courier
collects: stock is reserved, a parcel is packed and a van goes out before
anybody has paid. A very large order is the shape a prank takes. It ships
disabled (0) because the right number is a judgement about one shop's cash
flow, not a default -- but the mechanism is there, tested, and one row away.

### A made-to-order product, end to end

`trackInventory: false` has to be respected in more places than it first
appears, and missing one of them is how a shop ends up refusing to sell
something it can always make:

- `claimStock()` skips both the stock check and the decrement;
- the cart never marks the line `sold-out` or `reduced`;
- the product page says "Made to order" instead of a stock count, and shows no
  low-stock warning;
- product cards and the admin list say "Made to order" rather than "Sold out";
- the catalogue's "in stock only" filter and the offers query both keep it
  (`OR: [{ trackInventory: false }, { totalStock: { gt: 0 } }]`);
- the dashboard's "low stock" and "sold out" tiles ignore it, or it would be a
  standing false alarm;
- cancelling an order containing it restocks nothing, because nothing was
  taken.

The harness proves the whole list by selling a product out for real, switching
the flag off through the admin form, buying three at a stock of zero, and
checking the stock is still zero afterwards.

## Admin orders (phase 7)

| Route | Rendering | Notes |
| ----- | --------- | ----- |
| `/admin/orders` | partial | queue with status tabs, counts, search, paging |
| `/admin/orders/[number]` | partial | one order: items, history, and every move |

`lib/orders-admin.ts` holds the rules; the Server Actions in
`app/admin/(shell)/orders/actions.ts` authorise and pass the admin in. Every
screen is uncached -- an order list that lagged behind the courier would be
worse than useless.

### The transition map is the feature

```
PENDING -> CONFIRMED -> PACKED -> SHIPPED -> DELIVERED
   \__________\___________\_________\___> CANCELLED
```

`NEXT_STATUSES` is read in two places: the page renders a button per legal
move, and `advanceOrderStatus()` refuses anything else. The current status is
re-read inside the transaction and compared there, so two admins clicking at
the same moment cannot both write an event -- the second is told the order has
already moved.

`DELIVERED` and `CANCELLED` are both terminal. A delivered order that comes
back is a refund, not a reversal of the delivery; an order cancelled by mistake
is placed again rather than un-cancelled, which keeps the stock arithmetic
honest because cancelling already put the stock back.

### Delivering a cash order collects the cash

Marking a COD order `DELIVERED` also sets `paymentStatus: PAID` and stamps
`paidAt`, as its own event. Leaving it `UNPAID` would make the dashboard's
takings fiction. `UNPAID -> PAID` is still available on its own, because a
courier sometimes hands the money over before the paperwork catches up, and
`PAID -> REFUNDED` records money going back.

A refund restocks nothing. Whether the goods came back is a separate question
with a separate answer, and the history shows both decisions.

### Cancelling is the restock path

`cancelOrder()` puts the stock back, re-syncs `Product.totalStock` and writes
the event in one transaction, then the action invalidates `products` and each
product's tag. An order marked cancelled whose stock stayed reserved would
quietly shrink the sellable inventory every time somebody changed their mind.

Two kinds of line are skipped: one whose variant has since been deleted
(`OrderItem.variantId` is `SET NULL`, so there is nothing to add to) and one on
a product that does not track inventory. The event records how many units
actually went back, which is the number the harness asserts.

### Everything is attributed

Each change writes an `OrderEvent` with the admin's id and name in the message.
"Who marked this shipped" is the first question asked when a parcel goes
missing, and `NOTE` events let whoever answers the phone leave the next person
something to read. Notes are internal; the customer's receipt shows status and
totals, not the history.

## Settings and pages (phase 8)

| Route | Rendering | Notes |
| ----- | --------- | ----- |
| `/admin/settings` | partial | the key/value `Setting` table, in two forms |
| `/admin/pages` | partial | the written pages behind `/p/[slug]` |
| `/admin/pages/[id]` | partial | one page, plus delete |

### One table, two forms, two different risks

`/admin/settings` writes the same `Setting` table that `/admin/home` does, but
through two separate actions, because the two halves fail differently:

- **Store settings** are presentation, and the blast radius is the whole site.
  `Intl.NumberFormat` throws on a currency code that is not three letters, and
  it runs inside the layout -- a bad code saved here would take every page
  down, so `StoreSettingsSchema` checks the shape before the row is written.
  Saving calls `updateTag("settings")`, which is the one invalidation that has
  to reach everything: the header, the footer, every price on every card.
- **Order limits** are a safety control. They are written by their own action
  and invalidate *nothing*, because `getOrderLimits()` is deliberately
  uncached (see "Stock flags and order limits"). Lowering a ceiling applies to
  the next request, including to a basket somebody is already holding.

Saving one must not be able to fail because the other was wrong, which is the
whole reason for two forms rather than one. Money is shown and typed in major
units and stored in minor units, the same shape the seed writes, and
`writeSettings()` puts a batch in one transaction -- a half-saved screen would
show the new store name beside the old currency, and the storefront would
render exactly that.

One cross-field rule lives in the action rather than the schema: a line ceiling
above the order ceiling is refused, because the line limit could never be
reached and the shopper would be told a number that is not true.

### The page editor is the cache invalidation story in miniature

A CMS page is three cached things: the page itself (`page:<slug>`), the footer
link list and the sitemap (both `pages`). Every write invalidates both tags,
and a rename invalidates the old slug as well as the new one -- otherwise the
URL that no longer exists keeps serving the page from the cache. The harness
asserts all four halves: publishing shows the page, links it in the footer and
lists it in the sitemap; renaming moves it and kills the old URL; deleting
takes all three away.

Unpublishing is kept distinct from deleting, and the delete card says so. A
draft keeps its text and loses its URL; a delete loses the text.

### The dashboard's numbers are links

The dashboard (`src/app/admin/(shell)/page.tsx`) runs in the order of a working
day: shortcuts, the order queue stage by stage (with a fifth step for delivered
orders whose cash is not recorded yet), the six orders that have waited longest
drawn with their artwork, whatever else needs attention, sales over a chosen
span (`?range=7d|30d|90d|12m`, each headline figure against the span before it,
via `previousRange` in `lib/report-range.ts`), the shop's all-time figures, the
latest activity (owners only) and cart housekeeping. Each block reads its own
data behind its own `<Suspense>`, and its styles are the `.dash-*` rules in
`admin.css`.

Each figure links to the screen that can act on it, including two new product
filters (`?stock=low`, `?stock=out`). Both ignore products that do not track
inventory -- a made-to-order product sitting at zero is not a problem to fix,
and the tiles already exclude it, so the filter behind the tile has to agree.
The harness checks each filtered list against the same query the tile counts
with, which is how a disagreement between the two would be caught.

## Admin accounts and the two roles

| Route | Rendering | Notes |
| ----- | --------- | ----- |
| `/admin/users` | partial | who can sign in; owner-only |
| `/admin/users/[id]` | partial | details, role, password, two-step, deactivate |
| `/admin/account` | partial | the signed-in admin's own two-step sign-in |
| `/admin/activity` | partial | who changed what, shop-wide; owner-only, read-only |
| `/admin/import` | partial | connect to a WooCommerce shop or upload its export; owner-only |
| `/admin/import/[id]` | partial | map, preview, commit, resume, report |
| `/admin/search` | partial | one box over orders, products, customers, pages |

`lib/admins.ts` owns the rules. `AdminUser.role` existed from phase 2 and did
nothing until now: `requireOwner()` was defined and never called, which is the
worst of both worlds -- the model implied a boundary the code did not enforce.

### Staff run the shop, owners change what it is

| Owner only | Staff and owners |
| ---------- | ---------------- |
| `/admin/settings` (both forms) | products, variants, stock, images, options |
| deleting a product, category or page | the whole order queue, and cancels |
| `/admin/users` | home page, categories, reviews, written pages |
| `/admin/activity` | the search box, and every screen it reaches |

The split is "can this be undone from inside the admin?". Cancelling an order
restocks and leaves a trail, so staff may do it; deleting a product takes its
images off the disk and cannot be walked back, so it is an owner's call. A
currency code is owner-only for a different reason: it reaches every price on
the site through the layout.

Actions call `requireOwner()`, which **throws**. Screens ask `isOwner()` and
render an explanation instead, because staff who followed a nav link have done
nothing wrong and a 500 reads as a broken shop. The harness checks both
halves: the settings screen shows "Owners only" and no currency field to a
staff session, and a staff POST straight to the settings action leaves
`store.name` alone.

The throw is deliberate, and it is why `Error: This action is for owners only.`
appears twice in a clean production log: the harness provokes it on purpose.
An attempt to reach an owner-only action with a staff session is worth a line
in the log -- it cannot happen through the UI -- so it is the one error the log
check expects to find, and the only one.

### Three ways a valid token stops working

`getCurrentAdmin()` re-reads the admin row on every request -- there is no
session table -- and refuses when the row is gone, when `isActive` is false,
or when the token's epoch is behind the row's `sessionEpoch`. So deactivating
somebody ends the session they are holding, on their next request, not at
token expiry.

`sessionEpoch` is a counter, not a timestamp, and that was a correction. The
first version compared the token's `iat` against `passwordChangedAt`: `iat`
has one-second resolution, so a token issued in the same second as a reset
outlived it. The harness hit that window on its first run -- it drives the
reset faster than a person could. A counter is exact, and it sidesteps every
timezone question a clock comparison invites. `passwordChangedAt` is still
written, now purely so the screen can say when the password was last set.

Accounts are deactivated, never deleted. An admin's name is quoted in the
`OrderEvent` history, and "marked shipped by Asma" has to keep meaning
something after Asma leaves.

### The guards that stop a shop locking itself out

An owner cannot change their own role or deactivate their own account (ask
another owner -- an accident there cannot be undone from inside), and the last
active owner can be neither demoted nor deactivated. `activeOwnerCount()` is
the one number that must never reach zero; every guard is in `lib/admins.ts`
rather than in a form, so it holds for a direct POST too.

### Two-step sign-in is off until an admin turns it on

TOTP (RFC 6238), hand-written in `lib/totp.ts`: a chart library's worth of
dependency for an HMAC, a truncation and a modulo that `node:crypto` already
has most of. It is pure, so the RFC's published test vectors are the unit
test, and the harness carries a second implementation -- codes generated by
the function that checks them would agree with each other while both were
wrong.

Nobody can switch it on for somebody else. The second factor is a key on a
phone, and only the person holding the phone can prove it arrived: the owner's
screen offers to take it away, never to grant it. Turning your own off costs a
code, so a borrowed session cannot quietly remove the thing protecting it.

The login form stays one form. A password that is right on an enrolled account
comes back as `needsCode`, the form grows a field, and the password is posted
again with the code -- so there is no half-signed-in cookie, no challenge
token and no second table, and the only thing ever written is a session, once
both halves are in. The code is read only after the password has been proved
right, which is what keeps the form from telling a stranger which accounts
have it on. Email and password are controlled inputs for exactly this reason:
React empties an uncontrolled field once a form action has run.

Three things make a stolen code useless. The matched 30-second step is stored
and refused next time, so a code read over a shoulder dies at once rather than
after its ninety seconds; five wrong codes per account per ten minutes is a
refusal, not a slowdown, which is affordable here because reaching it costs
the password first; and the secret is encrypted with the settings key
(`lib/secrets.ts`), so a database dump is not a code generator.

The eight recovery codes are hashed with a single SHA-256 pass -- they are 80
random bits, so there is no dictionary for a slow hash to defend against --
and they are shown exactly once, by the action that makes them. They survive a
rotated `SESSION_SECRET`, which the encrypted secret does not: the way out of
a broken key is the same as the way out of a lost phone.

### A stale cookie must not start a redirect loop

`proxy.ts` and `requireAdmin()` can chase each other. The Proxy only checks
that a cookie is *present* -- it never verifies the token, by design -- so a
stale cookie is still a cookie: visiting `/admin/login` with one gets
redirected to `/admin`, where `requireAdmin()` refuses the token and
redirects back to `/admin/login`. The browser spins, which is what a loop
looks like from the outside: a page that reloads and never settles. Any token
the shop will not accept does it -- one signed with an older
`SESSION_SECRET`, one whose `sessionEpoch` is behind, one belonging to a
deleted row.

The fix is a handshake, because **a cookie cannot be cleared by the page that
noticed**: only Proxy, a Route Handler or a Server Action may write one.
`requireAdmin()` therefore redirects to `LOGIN_EXPIRED_PATH`
(`/admin/login?expired=1`), and the Proxy, seeing that marker, lets the
request through *and* deletes the cookie. The next request has no cookie at
all, so the ordinary rules apply. The login page explains itself from the same
parameter, behind its own `<Suspense>` boundary so the form keeps its
prerendered shell.

The optimistic redirect is unchanged for a session that works: `/admin/login`
with a good cookie still goes straight to the dashboard. The harness asserts
both halves, plus that the dead cookie comes back cleared.

### A revoked session gets a 200, and no data

`requireAdmin()` redirects from inside a `<Suspense>` boundary, so on a PPR
route the shell has already been flushed with a 200 and the redirect travels
in the stream: a revoked cookie gets the chrome, no admin data in it, and a
client-side navigation to `/admin/login`. Measured, not assumed -- the staff
session that was just deactivated gets no "Search name or SKU" back, which is
what the harness asserts. With JavaScript off that visitor sees an empty
shell rather than a login form, the same structural trade-off as a draft
product URL answering 200 with not-found UI. What matters is that no data
crosses the boundary.

## Fulfilment: the paper and the spreadsheet

| Route | Rendering | Notes |
| ----- | --------- | ----- |
| `/admin/orders/[number]/slip` | partial | the packing slip, outside the shell |
| `/admin/orders/slips?numbers=…` | partial | a batch of slips, one per sheet |
| `/admin/orders/export` | route handler | the queue as a CSV |

All three are reachable from the queue: every row links to its slip, the
filter card has an `Export CSV` link that carries the current filters, and the
bulk bar prints or moves whatever is ticked.

### The slip is outside the `(shell)` group on purpose

`app/admin/orders/[number]/slip/` sits beside the group rather than inside it,
so it gets the root layout and nothing else. A slip rendered inside the admin
shell is a slip that prints the sidebar -- and `print:hidden` on the nav would
only hide it, leaving the sheet laid out in the leftover column. The page *is*
the sheet: a 210mm-wide white article in black text, with no dark-mode
variants, because this element is a page of A4 that happens to be on a screen.

Two things Tailwind cannot express live in a one-line `<style>`: `@page { size:
A4; margin: 12mm }`. Without it the browser prints its own header, footer and
half an inch of margin. The toolbar is the only screen-only element, and it
carries `print:hidden`. Its `Print` button is a client component that hides
itself under `.no-js` -- `window.print()` is pure convenience, Ctrl+P does the
same thing, and a button that does nothing is worse than no button.

### What the box says

The slip's one loud element is the amount to collect, and it is driven by
`paymentMethod === "COD" && paymentStatus === "UNPAID"`. Paid and refunded both
print "nothing to collect ... do not take cash from the customer", because the
failure this guards against is a driver asking for money that has already
changed hands. The first version keyed off `paymentStatus !== "PAID"`, which
had a refunded order still demanding cash; the harness checks both branches
now.

That sentence is built as one interpolated string rather than several JSX
children. React separates adjacent text nodes with comment markers, so
`marked{" "}{status}` renders as `marked <!-- -->refunded` -- harmless on
screen, but it means a line a packer reads is not one run of text in the HTML,
and no string search over the page can find it.

### The bulk bar: one form, one button each

The queue's table is wrapped in a single form. Every row carries a checkbox
named `numbers`, and every button on the bar is a submit with its own `op`
value -- `slips`, or a target status. That is how one form with no JavaScript
offers five different operations: the pressed button is what tells the server
which was meant. `SelectAll` ticks the boxes through `form.querySelectorAll`
and hides itself under `.no-js`, because a "select all" that selects nothing
is a trap.

The moves offered are fixed rather than computed from the selection. Which
transition is legal differs per order, and `advanceOrdersInBulk()` checks each
one anyway -- sequentially, each in its own transaction, because the orders
are independent and one already-shipped order must not stop the other nine
being packed. It returns both lists, and the action names the ones it could
not move with the reason the server gave: *"1 order moved to shipped. 1 left
alone: ORD-000000-NOSUCH (No such order)."* A bulk action that reports "done"
while silently dropping half the selection is worse than no bulk action.

**Cancelling is refused in bulk**, in the library and not merely left out of
the UI. It restocks, and it is the one move that cannot be undone from inside
the admin, so it stays a decision made one order at a time with the order in
front of you.

Printing redirects instead of returning a message, because the answer to
"print these" is paper, not a sentence: the action sends the browser to
`/admin/orders/slips?numbers=…`. The numbers ride in the URL so a batch can be
re-printed or sent to whoever is at the printer; they are order numbers, which
any receipt-holder already has, and the page is behind `requireAdmin()`
regardless. `PackingSlip` is a shared component so a slip printed from the
batch cannot differ from the same slip printed from the order, each wrapped in
`break-after-page` (`last:break-after-auto`, or the stack ends with a blank
sheet). Orders asked for but not found are **named** on the page: a packer who
ticked six and got five sheets has to know which one is missing before the
parcels go out.

### The CSV is a route handler, because the answer is a file

`/admin/orders/export` is a plain GET link: it downloads with JavaScript off
like everything else here, and the URL carries the filters, so
`/admin/orders/export?status=CONFIRMED` is "the orders I have to pack",
bookmarkable and sendable. `orderWhere()` in `lib/orders-admin.ts` is shared
with the screen, so *export* always means *what I am looking at* -- every page
of it, oldest first, which is the opposite of the screen because a spreadsheet
is read top down as a day's work. `ORDER_EXPORT_LIMIT` caps it at 5,000 rows;
past that somebody wants a database dump, not a download button.

Reading the URL and the cookie both stop prerendering, so the handler needs no
route config. It answers `no-store` -- the file is full of names, addresses and
phone numbers -- and a signed-out click redirects to the login page rather than
handing back a file-shaped error.

### Two rules in `lib/csv.ts` that most CSV libraries leave to the caller

**Every field is quoted**, and quotes inside are doubled per RFC 4180. It costs
a few bytes and removes the whole class of "the address had a comma in it" bug.

**A field that could start a formula is prefixed with an apostrophe.** A
customer whose name is `=HYPERLINK("http://evil","Click")` has otherwise
written a working phishing link into every spreadsheet the shop opens -- the
file is harmless until the moment it is the shop's own staff opening it, which
is what an export is for. `=`, `+`, `-`, `@`, tab and CR all count. It does
show up on a phone number typed as `+1 555 0133`, and the harness asserts that
cell reads `'+1 555 0133` exactly, because the alternative is a spreadsheet
that evaluates whatever a stranger typed into a checkout form.

The file leads with a UTF-8 BOM, or Excel on Windows reads it as the system
codepage and mangles every name with an accent in it. Testing that took
reading the response as **bytes**: the fetch spec says `res.text()` decodes
UTF-8 *and strips a leading BOM*, so the one property that makes the file open
correctly is invisible to a text read.

## One search box for fourteen screens

Every list screen has its own filter, which is the right tool once you know
which screen you want. `/admin/search` is for the other half of the job: a
customer rings up with a phone number and the answer is on one of fourteen
screens.

`searchAdmin()` in `lib/search.ts` runs six `contains` queries in parallel --
orders by number, name, email, phone and city; products by name, slug and
variant SKU; customers; categories; brands; and pages **by their body text**,
because "where does it say 14 days?" is what those pages are actually searched
for. Each group is capped and returned in its own natural order; groups with
no hits are dropped, so the page shows only what matched.

Deliberately not a MySQL full-text index. The catalogue of one shop is
thousands of rows, not millions, and full-text would mean a migration, a
minimum word length and a stopword list standing between an admin and a
surname. Deliberately not a popover of suggestions either: a page costs one
keypress more and buys a result list that works with scripting off, survives a
reload, can be sent to a colleague, and shows every group at once.

Two letters minimum (`SEARCH_MIN_LENGTH`), because one matches most of the
shop. The box itself lives in the shell, so it is on every screen; the only
thing its client component adds is the `/` shortcut, and that is ignored while
the cursor is in a field -- otherwise a slash would be unwritable in a product
description.

## The activity log

`ActivityLog` is one row per change an admin made, shop-wide, and
`/admin/activity` reads it newest first with filters for who, what kind of
thing, and words in the message.

The "who" filter carries a **name**, not an id, and so does the dropdown it
is built from. An account deleted and made again is two ids and one
colleague; a list offering the same name four times with no way to tell them
apart is worse than one that over-matches by a person in the rare case of two
colleagues who share a name.

**It is not a foreign key to `AdminUser`.** `actorName` is a snapshot, so the
log still reads correctly after an admin is renamed or their row is gone. An
audit trail that can be rewritten by editing another table is not an audit
trail. For the same reason the screen is read-only and there is no delete
button, and none is coming.

**`recordActivity()` never throws.** It is called after the change it
describes has already happened, so if the insert deadlocks or the table is
missing the right outcome is a shipped order with no log line, not an admin
staring at an error for work the shop has already done. The failure goes to
the server console, which is where a missing migration gets noticed.

**The message is a sentence, not a payload.** It is written for a person and
nothing parses it back, which is why the variant save logs the SKUs, prices
and stock numbers it wrote: the old value is the thing nobody can
reconstruct afterwards. What is deliberately left out is anything that is a
credential -- the mail settings log the host and the mode, never the password
or even whether one was typed, because every owner can read this screen.

**Orders are in it twice, and that is not a duplicate.** `OrderEvent` answers
"what happened to this order", which is what the order screen shows and what a
customer dispute is settled from. The activity log answers "what has been
happening in here", which no per-order timeline can. The one order write that
is *not* copied across is the note, because the note already is the order's
own history.

Owner-only, like Admins and Settings, and it explains itself to staff rather
than redirecting. What is **not** logged: image reordering and alt text,
logo and icon uploads, and anything idempotent that changed nothing -- a sweep
that deleted no rows writes no line.

## The product list catches up with the order queue

Three things the order queue had and the catalogue did not.

**A bulk bar.** The same shape as the queue's: one form wrapping the table,
checkboxes named `ids`, and each button naming its own `op`. Publish, draft,
archive, feature and unfeature. `publishedAt` follows the status the way the
product form does -- stamped on the first publish, cleared by a return to
draft, and left alone on a re-publish -- which is why `bulkProducts()` updates
row by row in one transaction instead of with a single `updateMany`: the new
value depends on what each row already held.

**No bulk delete**, refused in `lib/products-admin.ts` rather than merely left
out of the UI. It is owner-only, irreversible, and takes images off the disk;
the single delete on a product's own screen is the right amount of friction.
Every move the bar does offer can be undone from the same bar.

**A CSV, one row per variant.** The reason to export a catalogue is to work on
prices and stock in a spreadsheet, and those live on variants -- a
product-level file would have to average the prices or drop them. Costs are in
it, so it answers `no-store` like the order export. `productWhere()` is shared
with the screen, so *export* means *what I am looking at*.

**A sort control.** "Recently edited" stays the default, because the usual
reason to open this screen is to carry on with what you were doing. The others
are for the jobs where the order is the point: pricing a range, or counting
what is nearly out. An unknown value falls back rather than failing.

`/admin/customers/export` is the third file of the same shape, and it carries
what each account has spent -- with cancelled orders left out, because a "best
customers" list topped by somebody who ordered six times and took delivery of
none is worse than no list.

### Duplicating a product copies the files, not the paths

Adding the fifth colour of the same shirt was twenty fields, six option values
and the photographs uploaded again. `duplicateProductAction` copies the
details, the categories, the options and their values, the variants and the
images, and leaves the admin on the copy.

Three things it does not copy, each for its own reason:

- **the published state.** A copy is always a draft, so a half-edited
  duplicate cannot appear in the shop. The featured flag and the publish date
  go with it.
- **the SKUs.** `ProductVariant.sku` is unique across the whole catalogue, not
  per product, so `freeSku()` appends `-COPY`, then `-COPY-2`.
- **the reviews**, and the rating they add up to. Those belong to the product
  customers actually bought.

The images are copied as **files**: `copyStoredImage()` reads the original off
disk and writes a fresh one through the same `sharp` re-encode every upload
goes through. Sharing one path would mean deleting either product's picture
blanks the other, which the harness checks from both ends -- the copy's files
exist and differ, and deleting the copy leaves the original's pictures where
they were.

The option matrix is the fiddly part. The copy's option values are new rows
with new ids, so each variant's `VariantOptionValue` links have to be
re-pointed. They are matched on `(option name, value)`, which is what the
matrix means and is unique within a product. The harness asserts the one thing
that would otherwise rot silently: that no variant of the copy points at an
option value belonging to the original.

## Connecting to a live WooCommerce shop

The importer has two front doors. The file route asks the owner for the export
WooCommerce's own Products screen produces; this one asks for their shop's
address and a read-only key pair from *WooCommerce → Settings → Advanced → REST
API*, and reads the shop over `/wp-json/wc/v3/`. The whole feature is designed
in `docs/superpowers/specs/2026-11-16-woocommerce-csv-import-design.md`, which
chose the file route first and shaped it so that this one could reuse nearly
all of it. It does.

**One seam: `parseBatchFile()`.** A connected import is an ordinary import with
a different first step. The fetch writes a snapshot of drafts, and from there
the preview, the ledger, the chunked commit, the image pass, the stop button,
the resume, the report and the re-run guard are the same code running on the
same tables. `parseBatchFile()` branches on `ImportBatch.source` and nothing
downstream of it can tell the two sources apart.

**The decisions are imported, not rewritten.** `woo-rest.ts` maps the API's
JSON into the same `WooProductDraft` and `WooOrderDraft` the CSV reader
produces, and every judgement inside that mapping -- which of two prices the
shopper pays, what a blank stock number means, how a description is sanitised,
how a Woo status maps, what to say when the parts of an order miss its total --
is an import from `woo-products.ts` or `woo-orders.ts`. Two sources that each
decided for themselves would quietly disagree, and the owner would find out
from a customer charged a struck-through price.

**The key is never stored.** It arrives with every fetch request, from the form
the owner typed it into, and is written nowhere -- not on the batch, not in
settings. A consumer secret in the database outlives the import that needed it,
sits in backups, and travels in the next dump somebody shares, to save an owner
thirty seconds in the WooCommerce admin. The cost is stated on the screen:
closing the tab mid-fetch means pasting the key again to carry on, and nothing
already read is lost. It is also never put in a URL, which is what Woo's own
documentation suggests and what would copy the secret into this server's access
log, the shop's, and every proxy between.

**The fetch is paged like the commit, for the same reason.** A shop of 5,000
products is some hundreds of requests to somebody else's WordPress, including
one per variable product for its variations. Each press of the loop takes one
page of 25, appends it to the snapshot and returns where it got to; the screen
submits itself again until the server says finished. No single request has to
survive the job, which is the anti-goal that rules out doing it in one go --
and nginx's default 60-second proxy timeout would end that one go anyway.

The snapshot is **JSON Lines, appended**. Rewriting a growing file once per page
is quadratic: a 5,000-product shop would write about 500MB to store 20MB. The
line count is also the resume point, so a fetch that stopped halfway needs no
cursor of its own.

**`sourceRef` is the Woo product id, exactly as the CSV reader's `ID` column
is.** So a shop imported by file and then connected to recognises what is
already here and skips it, rather than importing the catalogue twice. That is
checked from both ends in `tests/import-e2e.ts`.

Three things only the API can get wrong, each handled by name:

- **Attributes that are not variation axes.** A Woo product carries attributes
  that are merely displayed (Material: Oak) alongside the ones variations are
  built from. Only `variation: true` axes become options here; treating the
  others as axes would multiply the variant matrix by values no variation will
  ever fill.
- **Attribute names that do not match between a product and its variations.**
  REST usually sends the label on both, but an older Woo or a renamed attribute
  sends the taxonomy key (`pa_size`) on one side and the label (`Size`) on the
  other. Matching on the raw string there loses every variation of every
  product in the shop, so the `pa_` prefix folds.
- **A variation left as "any size"**, which matches every value of an axis.
  This store's matrix has no cell for "any", so the product is refused with
  that reason rather than half-imported.

**Drafts and private products come too** (`status=any`): the owner is moving a
shop, not only its shop window, and everything lands as a draft here anyway.

## Pasting a table into a product description

A description is stored as HTML, because the one thing a product page really
needs structure for is a size or ingredients table, and flattening that to
plain text loses it. `lib/rich-text.ts` is the trust boundary that makes that
safe: markup is tokenised and the output is **rebuilt** from an allowlist of
tags, then attributes, then URL schemes, so nothing arrives in the output that
was not recognised on the way in. No `style`, no `class`, no `on*`.

The editor was a textarea of raw markup, which meant the table had to be
hand-authored in HTML. Nobody does that. What people do -- and what WordPress
has always supported -- is ask an AI for the table, copy it off the page, and
paste.

So the field is `contentEditable`, and its paste handler reads the
**`text/html`** flavour of the clipboard. That flavour was always there: a
textarea just uses `text/plain` instead, which is why pasting a table used to
give a wall of tab-separated words. The pasted markup goes straight through
`descriptionToHtml`, the same function the storefront renders with, so what
appears in the editor is what the shop will show and anything the allowlist
refuses is gone before it is ever on screen. It is sanitised again on save;
the editor is a convenience, never the check.

Three things worth knowing about that component:

- **The editor's HTML is set once.** React re-applies
  `dangerouslySetInnerHTML` only when the string changes, so holding it still
  is what keeps the browser's own caret and undo history working. Assigning
  `innerHTML` on a keystroke puts the caret back at the start of the field on
  every character.
- **The posted value starts as the stored string, not as the rendered HTML.**
  Opening a product and saving it without touching the description must not
  quietly rewrite a plain-text one into markup. Editing it does.
- **Both views stay mounted**, one hidden, so switching to the HTML view and
  back needs no effect and has no frame where the editor is empty. The HTML
  view stays because an imported Woo description sometimes needs surgery.

### The bug that only a real paste could find

`<meta>` was in the list of tags dropped *with their contents*, alongside
`script` and `style`. It is a **void** element, so no closing tag was ever
coming, and the sanitiser swallowed everything after it waiting for one.

Every browser puts `<meta charset="utf-8">` at the front of the clipboard's
`text/html`. So the first real paste of a table sanitised to nothing at all,
silently. `link`, `base` and `input` had it too. They now drop the tag and
keep reading; `title`, `head` and `textarea` are not void and still take their
contents with them, which is the half that must not regress -- a page title
has no business in a product description.

Fail-closed, so it was never a hole: it deleted content rather than passing
any through. It is also exactly the class of bug a unit test written from the
allowlist would not catch, because the allowlist was right.

## Housekeeping: clearing abandoned carts

There are no customer accounts, so a `Cart` row is created for anybody who
adds something -- every crawler, every abandoned browse, every harness run --
and nothing ever removed them. The dashboard grows a Housekeeping card when
the table is not empty: the counts for any admin, the form for an owner only,
because deleted rows do not come back (the same test that makes deleting a
product an owner's call).

"Quiet" is measured on both halves, in `lib/carts-admin.ts`. Nothing writes
the `Cart` row after it exists -- the items are their own rows -- so
`updatedAt` is effectively the creation time, and a cart with a recently added
item is live however old the cart is. The filter is therefore `updatedAt <
cutoff` **and** `items: { none: { addedAt: { gte: cutoff } } }`, which for the
default mode narrows to `items: { none: {} }`: empty carts only.

The store harness now sweeps behind itself too, for the same reason: browsing
creates a cart whether or not the step that caused it tracked the token, so
every run used to leave a handful of empty rows and the database drifted from
its seeded state. Its last cleanup step deletes every empty cart created since
the run started, and checks that none is left.

That default is the point. Left off, the sweep only removes carts with nothing
in them, which no shopper can miss. Ticked, it also deletes baskets somebody
left full, and a shopper who comes back finds theirs empty -- so the checkbox
starts off, asks `window.confirm` before it runs, and the schema refuses a
zero-day threshold outright, since a sweep with no threshold would empty the
baskets of everybody shopping right now. The items go with the cart on the
foreign key's cascade.

## The shop's logo

A setting like any other -- `store.logoPath`, empty until somebody uploads one
-- so the storefront header, the admin and the packing slip all pick it up
through the same `settings` cache tag, and a shop with no logo falls back to
its name set in type rather than to a broken image.

It is its own pair of actions rather than a field on the settings form,
because a file input cannot be given a value: folded into that form, the logo
would have to be re-picked every time somebody changed the phone number.
Upload writes the new path and then deletes the old file; removal clears the
setting and then deletes the file, in that order, because nothing can reach an
image the setting no longer names, and a file left on disk after that would be
an orphan no screen could show or clear.

The upload goes through `lib/uploads.ts` with a new `brand` bucket capped at
512px, which is wide enough for a header 40px tall on a retina screen and
small enough that nobody uploads a 4MB banner by accident.

### The bug that only a second settings key could find

`saveStoreSettingsAction` used to build its write by walking `SETTING_KEYS`.
That worked exactly as long as every key in that object belonged to this one
form. Adding `store.logoPath` -- a setting the store form does not own -- made
the loop write `undefined` for it, and `JSON.stringify(undefined)` is
`undefined`, which Prisma reports three layers down as a missing `value`
column: every save on the screen 500'd. The action now walks the parsed form
data instead, and `writeSettings` refuses an `undefined` value by name, so the
next version of this mistake says what it is instead of what it broke.

## Order email: somebody else's SMTP

A shop owner already pays for a mailbox. Rather than putting mail credentials
in the environment and a deploy between the owner and a change of provider,
`/admin/settings` takes the SMTP details -- host, port, TLS, username,
password, from name and address -- as settings rows, and `lib/mail.ts` reads
them **uncached** on every send. Mail settings are a kill switch as much as a
configuration: a cached copy would keep sending through a server the owner has
just turned off.

Three modes, because two of them are needed before the third works:

| `mail.mode` | what happens                                                   |
| ----------- | -------------------------------------------------------------- |
| `off`       | nothing is sent, and nothing is recorded                       |
| `log`       | the message is composed and written to the server log          |
| `smtp`      | the message goes out through the server configured above       |

`log` is how the harnesses exercise the whole path -- compose, send, record it
on the order -- with no mail server to stand up and nothing leaving the
machine, and it is how somebody writes the wording without mailing a customer
to read it.

### The password is the one setting that is encrypted

Every other setting is a plain JSON row. An SMTP password cannot be hashed the
way an admin's own password is, because it has to be replayed to the mail
server -- so it is encrypted with AES-256-GCM in `lib/secrets.ts`, which means
a database dump, a backup on a laptop or a careless `SELECT *` does not hand
over a working mail account that can send as the shop. GCM rather than CBC so
the ciphertext is authenticated: a row edited by hand fails to decrypt instead
of quietly becoming a wrong password.

The key is derived from `SESSION_SECRET` with HKDF and its own `info` string,
so there is one secret to deploy and it can never be confused with the one
signing sessions. The cost is explicit and worth stating plainly: **rotating
`SESSION_SECRET` makes the stored password unreadable**, and it has to be
typed in again. That is also the honest behaviour, and the settings screen
says so when it cannot decrypt rather than failing at the next order.

The field itself is write-only. It renders empty every time, and saving with
it empty keeps whatever is stored -- the only honest way to render a secret
the server will not read back to you, and it means fixing a typo in the from
address does not cost a working mail account. Clearing it is its own button.

### Three emails, and the fourth that was left out

Placed, shipped, cancelled. Confirmed and packed are the shop's own
bookkeeping, and a customer who is mailed about each of them learns to ignore
all of them -- including the one that says the parcel is on its way. New
orders can also send a copy to the shop's own inbox, once per order rather
than once per status change.

They are plain text. A cash-on-delivery confirmation is a short list of facts
-- what was ordered, what the courier will collect, where to look it up again
-- and plain text arrives intact through every client, needs no image hosting,
and cannot be mistaken for a phishing template. The link in it goes to
`/order/lookup?number=...` rather than to the receipt: the receipt is held by
a signed cookie that the phone reading the email will not have.

### Nothing may break the thing that triggered it

An email is scheduled with `after()` from `next/server`, so it runs once the
response has already gone out. A shopper is not left watching a spinner
because somebody's SMTP server is slow to answer, and "Mark shipped" does not
look broken when a mail host is down. `sendMail` never throws; it returns a
result, and the caller writes that result to the order's history as an
`OrderEvent` of type `EMAIL` -- so the question "was the customer actually
told?" is answered on the order's own page, in the same list as the status
changes.

The harnesses therefore poll for those rows rather than asserting them
straight after the POST: work deliberately moved off the request arrives a
moment after the response, and a check that does not wait is testing the
scheduler.

### `connection()` belongs to the page, not to the send

`getMailSettings()` calls `await connection()` so a prerender cannot bake the
shop's mail configuration into a static page. The send path calls
`readMailSettings()`, the same read without it, because an `after()` callback
runs when the request is already over and there is no render there to mark
dynamic.

### Gotcha: a prefix with a dot in it does not survive `split(".")`

The stored format is `enc.v1.<iv>.<tag>.<cipher>`, and the first version of
`decryptSecret` read it with `const [prefix, iv, tag, body] = stored.split(".")`.
The prefix contains a dot, so the value splits into five parts, `prefix` was
`"enc"`, and the check against `"enc.v1"` failed every time: **nothing
encrypted could ever be read back**. Encryption worked, the row looked right,
and the only symptom was the settings screen quietly reporting that the stored
password could not be read -- which is exactly the hint the harness was
checking, and how it was caught. The parse now counts the parts (base64 never
contains a dot, so the count is exact) and rebuilds the prefix from the first
two.

## A theme the shop owns

`/admin/appearance` sets the storefront's colours, how round its corners are
and which face its headings use. The whole thing is six colours per mode plus
two choices, stored as settings rows like everything else that changes without
a deploy.

Six, not twenty. Everything else a themed storefront needs -- the raised card
surface, the two muted text tones, the tinted panel behind a notice -- is
derived with `color-mix` in the CSS the shell writes:

```
--ink-soft:  color-mix(in oklab, <ink> 68%, <background>);
--ink-faint: color-mix(in oklab, <ink> 46%, <background>);
--accent-soft: color-mix(in oklab, <accent> 10%, <background>);
```

The browser does the mixing, in oklab, which keeps a blend perceptually even
rather than the muddy midpoint sRGB gives. More usefully: the derived tones
reference the stored ones, so changing the background moves everything that
was mixed from it, and there is nothing to migrate. What is stored is only
what somebody actually chose.

### Buttons are their own colour

Primary buttons used to be `bg-ink` -- the text colour, reused as a fill. That
works until a shop wants black text and a green Add to cart, so there is now a
`--button` token with its own setting. Its *label* is not stored: `readableOn()`
in `lib/theme-css.ts` computes relative luminance the way WCAG defines it and
returns white or near-black, so a shop that picks a pale yellow gets dark text
on it instead of the white that was hard-coded in nine places.

### One number behind every corner

`--ui-radius` feeds the whole Tailwind radius scale:

```css
--radius-md: calc(var(--ui-radius) * 0.75);
--radius-2xl: calc(var(--ui-radius) * 2);
```

The multipliers reproduce Tailwind's own ratios at the default `0.5rem`, so
"sharp / soft / round" is one value rather than a hunt through class names, and
nothing had to be re-tagged to make it work. `rounded-full` is `9999px` and
stays a pill either way, which is what keeps the badges and the cart pill from
turning into rectangles.

### Where the CSS goes, and why that is enough

The storefront shell renders a `<style>` holding the same custom properties
globals.css already defines. It only has to come **later in the document** to
win -- no `!important` and no `:root:root` specificity games. Two things fall
out of that: globals.css stays a working theme on its own (so a database with
no theme rows renders correctly), and the admin, which does not render that
layout, keeps its neutral palette whatever the storefront is wearing. That is
deliberate: the admin is the screen you fix a broken theme from.

The read is cached under its own `theme` tag rather than under `settings`. The
shell on every storefront route reads it, so a save has to reach the whole
site -- but the catalogue, which is far more expensive to rebuild, has nothing
to do with what colour the buttons are.

### The preview is the real cascade

`lib/theme-css.ts` has no `server-only` and no database import, so the live
preview on the admin screen calls the same `paletteVars()` the server does and
sets the result on a wrapper `<div>`. Inside it, the preview uses the real
component classes -- `bg-surface-raised`, `text-ink-faint`, `bg-button
text-button-ink` -- which resolve against the locally overridden properties.
There is no second implementation of the derivations to drift out of step,
and no mock of what a card looks like.

### Which of the two palettes a visitor sees

A theme is two palettes, and for a long time nothing could choose between
them: dark was `@media (prefers-color-scheme: dark)` and that was the end of
it. The practical consequence was that an owner on a dark laptop edited six
light colours, looked at the shop, saw no change, and concluded the feature
was broken -- it was showing them the dark palette, faithfully.

`theme.scheme` is now a setting with three values, and the mechanism is three
CSS rules that have to agree about specificity:

```
:root                                           the light palette, always
@media dark + :root:not([data-theme="light"])   dark, unless overridden
:root[data-theme="dark"]                        dark, whatever the device says
```

globals.css and the injected stylesheet use **the same selectors**, so the
shop's palette still beats the built-in one purely by coming later. Getting
this wrong is subtle: writing the guard in globals.css only would raise its
specificity from `:root` to `:root:not(...)` and quietly hand every dark-mode
visitor the built-in colours instead of the shop's.

`data-theme` is set in two places. When the shop forces a scheme, the root
layout renders the attribute server-side, so it is in the prerendered shell.
When the shop follows the device, an inline script in `<head>` restores the
visitor's stored choice before the first paint -- discovering it after
hydration means a dark page flashing white on every load. The switch itself
is `localStorage` and nothing else: it is a per-visitor preference, there are
no accounts to hang it on, and it must not vary a cached page.

The header switch holds no React state. Which icon shows is decided by CSS
from the same attribute, so the server and the browser render identical
markup and there is nothing to hydrate wrong; the `useState`-seeded-from-
localStorage version renders the wrong icon for one frame on every load. It
hides itself without JavaScript through the `no-js` class, because a switch
that cannot switch is worse than no switch, and it is not rendered at all
when the shop has forced a palette -- that is not a choice to offer.

### Gotcha: `color-scheme: light` stops `prefers-color-scheme: dark` matching

`color-scheme` is what makes native scrollbars, form controls and the canvas
behind a short page match the palette, so it belongs with the colours. Put it
in the base `:root` alongside the light palette, though, and the document has
declared that it supports *only* light -- at which point
`prefers-color-scheme: dark` stops matching inside it and every dark-mode
visitor gets a white page. It cost one build to find.

So the following-the-device branch declares `color-scheme: light dark`, and
only the rules that have actually committed to one palette narrow it. The
property is written exclusively by the storefront's own stylesheet, never by
globals.css, so the admin's form controls keep following the device whatever
the shop is forcing on its visitors.

### What "fully themed" turned out to mean

Half the storefront was ignoring the tokens. The catalogue filter bar imported
the **admin's** form classes, so a themed shop still got a zinc-grey panel at
the top of its listings; the variant picker, the pagination, the breadcrumbs
and every skeleton were hard-coded zinc pairs with `dark:` variants beside
them. Those are gone: each one became a token, and with it the `dark:` variant
it needed, because the tokens already flip. A theme that reaches only the parts
somebody remembered to tag is not a theme, and the way to find the gaps is to
set the accent to something loud and look for what did not move.

### Seven heading faces, one download

The shop started with two choices, `serif` and `sans`, where `serif` meant the
one display face the layout happened to load: Instrument Serif, which is tall
and tightly condensed. That is a real typeface with a real use, but it was
never chosen -- it was the only option, and on a long headline it reads as
stretched. So the choice became a list, and the list is in `HEADING_FONTS` in
`lib/theme-css.ts`: Fraunces (the new default), Playfair Display, DM Serif
Display, Instrument Serif, Space Grotesk, Outfit and Geist.

The two original keys keep their names and their meaning, so no stored row and
no preset needed migrating; `serif` is still Instrument Serif, now labelled
"tall and condensed" so it is picked on purpose.

Each entry carries a `stack`, not a family name:

```
fraunces: "var(--font-display-fraunces), Georgia, serif"
outfit:   "var(--font-display-outfit), system-ui, sans-serif"
```

The second name is the point. A heading that paints in the body sans and then
reflows into a serif is the most visible kind of font swap there is; falling
back to Georgia first makes the swap serif-to-serif and the reflow small.

#### `preload: false` is what makes this free

The declarations live in `lib/fonts.ts` because `next/font/google` has to be
called at module scope. The root layout then mounts the body pair plus *only*
the face the shop chose:

```tsx
className={`... ${geistSans.variable} ${geistMono.variable} ${HEADING_FONT_CLASS[theme.headingFont]}`}
```

That alone is not enough, and the first version of this shipped the bug:
**Next preloads every font it finds in a route's module graph, whether or not
its class is mounted.** `lib/fonts.ts` is imported by the root layout, so every
storefront page carried a `<link rel="preload" as="font">` for all six display
faces -- six downloads nobody asked for, which is worse than the single
hard-coded face it replaced. Measured in the browser, not guessed: eleven woff2
requests on the home page.

`preload: false` on each display face fixes it. Nothing is fetched until text
is actually set in the face, so a visitor downloads exactly one. The same page
now fetches three files: Geist, Geist Mono and the chosen face. The body pair
keeps its preload, because every page uses it.

`/admin/appearance` is the one screen that mounts all of them -- a picker that
draws every face in Geist is not a picker -- so the wrapper there carries
`ALL_HEADING_FONT_CLASSES` and the extra downloads stay on that page.

The harness checks the part of this that is visible over HTTP: three variable
classes on `<html>` and not seven, and `--display-family` naming the chosen
face with its fallback behind it. Preload links are not assertable -- React
injects them on the client, so they are absent from the server HTML in both
dev and production -- so that half was verified in the browser instead.

### The scrollbar is a platform decision, so the rows make it themselves

`overflow-x: auto` draws a different thing depending on who is looking. macOS
fades an overlay bar in over the content and out again, so the designer who
built the row never saw a bar at all. Windows and most Linux desktops reserve
space for a classic one and leave it there permanently. Half a dozen rows in
this storefront scroll sideways, and on those machines every one of them had a
grey slab ruled underneath it.

The worst was the testimonial marquee, because its track is deliberately wider
than its viewport -- that is what makes the loop seamless -- so its bar was
there at every moment, under quotes that were already sliding past on their
own. Next to it the category row, the phone nav strip, the product gallery and
its thumbnails.

Two classes in `globals.css` settle it, and which one a row gets is a question
about the row, not about the bar:

| | `.scroll-none` | `.scroll-slim` |
| --- | --- | --- |
| draws | nothing | an 8px bar, thumb mixed from `--ink` |
| for | rows of links, carousels with their own controls | the admin's data tables |
| used by | category icons, phone nav, PDP gallery and thumbnails, testimonials, admin nav strip | orders, products, the variants editor |

Hiding a scrollbar is only safe when something else does its job. On every row
that gets `.scroll-none` the children are links, so Tab scrolls the next one
into view whether or not it is on screen; a wheel, a trackpad and a finger all
work with nothing to grab; and the category icons are circles, so the half one
cut off at the edge says "more this way" more clearly than a grey bar ever did.
The product gallery has the thumbnails underneath as its real control. Nothing
is reachable only by dragging a bar, which is the test.

The marquee is the one exception, and it earns it: under
`prefers-reduced-motion` the animation stops and scrolling becomes the only way
to reach the fifth quote, so the last rules in the file hand it the slim bar
back. They are last on purpose -- same specificity as `.scroll-none`, later in
the document, which is the same tiebreak the theme stylesheet uses.

The thumb is `color-mix(in oklab, var(--ink) 22%, transparent)` rather than a
stored grey, so it follows the shop's palette into either mode with no second
colour to keep in step, and the track is left transparent so the bar reads as
part of the panel instead of a gutter beside it. Both halves of the declaration
are load-bearing: `scrollbar-width`/`scrollbar-color` are what Firefox reads,
and WebKit still only takes the `::-webkit-scrollbar` pseudo-elements.

### The banner has four sizes, and one of them leaves the page column

Every storefront page is laid out inside `max-w-6xl` with a 1rem gutter, and
the hero was no exception: on a wide monitor a 1120px banner sat marooned in
the middle of a 2000px window with 56px of the main element's own padding above
it, which reads as a card that failed to load rather than as a hero.

Two separate fixes, because they are two separate problems.

**The gap above it.** `heroFrameClass()` pulls the banner up by exactly the
padding the layout puts on `<main>` (`-mt-10 sm:-mt-14`), so it meets the
header. The hero also moved out of the home page's `space-y` list: inside it,
the banner carried a section gap on top of that padding, and the list now
starts below it with an explicit `mt-14 sm:mt-20`.

**The space beside it.** That is a choice, not a bug, so it became a setting --
`home.hero.size`, edited on the same card as the section toggles:

| | shape | column |
| --- | --- | --- |
| Small | 21:6 strip | inside the page |
| Medium | 21:9 | inside the page (the default) |
| Large | 16:9 | inside the page |
| Full width | 24:9, capped at 34rem | edge to edge |

The sizes live in `lib/hero-size.ts` rather than in `lib/home.ts` for the same
reason the palette lives in `lib/theme-css.ts`: the slider and the admin picker
are both client components, and `lib/home.ts` has Prisma behind it.

#### Full width, and the scrollbar that makes it hard

`.full-bleed` escapes the centred column with margins alone --
`margin-inline: calc(50% - 50vw)` -- so the element keeps its place in the flow
and the content after it follows normally. `50%` is half the column, `50vw` is
half the viewport, and the difference is the gutter.

The catch is that `100vw` counts the vertical scrollbar and the column does
not, so on Windows and Linux the banner overhangs by half a scrollbar at each
end and the document gains a sideways scrollbar. `overflow-x: clip` on `body`
crops it. `clip` rather than `hidden` matters: `hidden` would turn the body
into a scroll container and silently break `position: sticky` anywhere inside.

Measuring the scrollbar in CSS instead looks like it should work and does not.
`body { --scrollbar: calc(100vw - 100%) }` is re-resolved against whichever
element reads it, so the hero computes it against the page column and gets a
meaningless number; registering it with `@property` and `syntax: "<length>"`
rejects the percentage outright and leaves the initial value, which is the
worst case because nothing errors -- the correction is simply always zero. It
was written, measured, found to be doing nothing, and removed.

At full width the headline is held to `max-w-6xl px-4`, the header's own
column, so it starts on the same line as the nav and the product grid rather
than against the glass.

## What the crawlers are told

Four audiences read this shop without buying anything: a search index, an
answer engine assembling a snippet, a language model asked a question about
it, and a person who landed on page four of the catalogue from a search
result. `lib/seo.ts` is written for all four at once, and its one rule is
that **no fact is stated twice**.

Every title, description, breadcrumb, price, availability, rating and
question is derived from the catalogue and the settings table at render time.
There is no per-page SEO panel, no "meta description" field to fill in and
forget, and no second copy of the shop's facts to drift. Publish a product
and it is in the sitemap, in `/llms.txt`, in the listing's `ItemList` and in
its category's collection, with its real price and its real stock, because
all of those are reading the same rows the page is.

The exception is `/admin/settings` → **Search & AI**, which holds the handful
of things no query can answer: the social profiles that are genuinely the
shop's, the Search Console token, a delivery window, a returns window, and
whether AI crawlers are welcome. Those default to blank, and blank means the
matching schema.org property and FAQ entry are **absent** rather than
guessed. A returns policy in structured data is a promise; the code will not
make one up on the shop's behalf.

### Faceted URLs: the thing that quietly makes a catalogue uncrawlable

The filters are a GET form and the pagination is plain links, because that is
what makes the catalogue work without JavaScript. The cost is that every
combination of query, category, sort and page is a real, linkable URL -- a
few thousand of them over a catalogue of any size, nearly all showing the
same products in a different order. Left alone that is a crawl budget spent
on permutations.

So each one says what it is, from `generateMetadata`:

| URL | What it says |
| --- | --- |
| `/products` | indexable, canonical to itself |
| `/products?page=3` | indexable, canonical to itself, `rel=prev`/`rel=next` |
| `/products?sort=name` | `noindex, follow` |
| `/products?q=belt` | `noindex, follow` |

`follow` matters as much as the `noindex`: a filtered page is still full of
links to real products, and for something on page four that link may be the
only way in. For the same reason the filtered URLs are **not** disallowed in
robots.txt -- a URL a crawler may not fetch is a URL whose `noindex` can
never be read, which is the one reliable way to end up with a page that is
both uncrawlable and indexed.

Canonicalising page 3 back to page 1 is the other obvious move, and it is a
trap: it tells Google page 3 is a duplicate, and the products that only
appear there lose their one internal link.

### Reading searchParams in `generateMetadata` has a price, and it is worth it

Those rules need the query string, which makes the metadata resolve at
request time rather than at build. Next handles that by streaming the
`<head>` tags for a normal visitor and **blocking** for crawlers, so the page
still prerenders and a search engine still gets a finished head. The static
shell is unaffected because the grid already streams.

The default blocking list covers Google, Bing and the social unfurlers but
not the agents that read a page to answer a question, so `next.config.ts`
extends it with GPTBot, ClaudeBot, PerplexityBot and the rest. It composes
that regex from Next's own `HTML_LIMITED_BOT_UA_RE` rather than copying it,
because setting the option *replaces* the default -- a copy would silently
stop covering a bot the day Next added one, while a broken import is a loud
build error.

### Entities, not pages

The home page carries an `OnlineStore` and a `WebSite` node with fixed
`@id`s. Nothing else redescribes the business: a product's seller, a
collection's `about` and the site's publisher are all `{"@id": ".../#organization"}`.
That is the whole of "entity SEO" in practice -- four pages that reference
one id describe one shop, while four pages that each spell out a name and a
logo describe four shops that happen to have the same name.

Listing positions are absolute across pagination, so page 2 says it holds
items 13-24. A second `ItemList` starting at 1 is a second list.

### The FAQ is generated, and that is why it is true

`storeFaqs()` writes the questions from the settings table: how payment
works, what delivery costs (with the free-shipping threshold if there is
one), how long it takes, whether there is a returns window, how to find an
existing order, how to make contact. Change the shipping rate and the answer
changes with it.

They are rendered on the page in `<details>` elements as well as marked up as
`FAQPage`. Both halves are deliberate: markup whose answer is not visible on
the page is what search engines discount, and `<details>` keeps every answer
in the HTML whether or not anyone clicks, so a crawler, a screen reader and a
visitor with scripting off all get the same text. The section carries a
`speakable` selector, which is the only machine-readable hint a voice
assistant gets about which sentence actually answers the question.

Note that Google restricted FAQ *rich results* to government and health sites
in 2023. The markup is still read by answer engines and still correct, and
the visible version is the part that sells.

### `/llms.txt`

One Markdown file at the root: what the shop is, how ordering works, the key
pages, then every published product grouped by category with its price,
availability and one line of description. An assistant asked "does this shop
sell belts and what does delivery cost" can read one file instead of parsing
a dozen HTML pages.

It is generated from `listCatalogueDigest()`, so there is nothing to keep in
step, and it is withdrawn with a 404 when the shop turns AI crawlers off --
serving a file written for assistants while telling them in robots.txt to go
away would be talking out of both sides of the mouth.

### The sitemap says when, not just what

Each entry carries the row's own `updatedAt` rather than the time the file
was generated. A sitemap claiming every URL changed this morning teaches a
crawler to ignore the field; one that names the three products that actually
changed gets those three recrawled. Products carry their first image too,
which is how product shots reach image search -- they are already uploaded,
they were simply never discovered when the only thing linking to them was a
grid.

## Brands (phase 9)

A brand is a row, not a string on the product. The alternative -- a text field
somebody types the maker's name into -- gives you six spellings of the same
company within a month, no page to send a customer to, and nothing to filter
on. `Brand` carries its own slug, description, logo, website and position, and
`Product.brandId` points at it.

That column is nullable and stays nullable. A shop selling its own goods has
no brands to speak of, and the relation is `onDelete: SetNull`: deleting a
brand must never take a catalogue with it. The seed leaves every fifth product
unbranded on purpose, so the no-brand path is exercised by every run of the
harness rather than discovered by the first shop that has one.

### A hidden brand is no brand, everywhere at once

`isActive` on a brand is storefront visibility, not a soft delete. The
catalogue read maps a hidden brand to `null` in `toCard()` and in the product
detail, so hiding a brand removes it from cards, from the product page and
from the markup in one move while the products stay on sale. The admin's
product picker deliberately lists hidden brands anyway: a product may sit on a
brand that is not announced yet, and the picker is where that is decided.

### A rename invalidates more than the brand

Cards and product pages print the brand's name, so `updateBrandAction`
invalidates `TAGS.products` as well as `TAGS.brands` and `TAGS.brand(slug)` --
and both slugs when the slug itself changed, since the old brand page has to
stop serving the old name. Getting this wrong is invisible in dev and lasts
until the `cacheLife` lapses in production, which is the worst shape a cache
bug can have.

### The brand page is a category page with one more rule

`/brand/[slug]` mirrors `/category/[slug]`: same filter bar, same pagination,
same `CollectionPage` markup, same `noindex, follow` on any filtered or sorted
view with each real page canonical to itself. The one difference is that
`catalogHref()` drops the `brand` parameter on a `/brand/` path -- the brand is
already the page, and a `?brand=` on top of it would be a second URL for the
same list, which is the faceted-URL trap described above wearing a hat.

Brands also replace a lie in the markup. `productJsonLd` used to name the shop
as the `brand` of everything it sold, because that was the only name it had.
`brandRef()` now names the brand when there is one and falls back to the shop
when there is not, which is the honest version of the same field.

## The member portal (phase 9)

Ordering never required an account and still does not. The portal exists for
the question that arrives by telephone -- "where is my order?" -- and it holds
nothing the order page does not already show the person holding the receipt.
That framing is what keeps it small: no wishlist, no saved baskets, no
loyalty, no marketing list.

### Two kinds of session, one secret, no crossover

`lib/member-session.ts` is a copy of the admin's session in shape and shares
`SESSION_SECRET`, with one deliberate difference: the token is signed with
`setAudience("member")` and verified with `audience: "member"`. Without that,
a valid admin token in the member cookie -- or the reverse -- is a signed token
the other half would accept. One secret, two audiences, no third thing to
configure.

Revocation is the same `sessionEpoch` counter the admin accounts use: the
number is in the token and in the row, and a mismatch is a dead session.
Closing an account bumps it, so does changing a password, and the browser that
changed the password is re-issued a cookie on the spot so it alone survives.
A clock comparison would have been simpler and wrong: it revokes everything
issued in the same second as the change, including the cookie being written.

### Three proofs an order is yours, and an address is not one of them

An order joins an account exactly three ways: it was placed while signed in,
the browser holds the signed receipt cookie for it, or somebody typed the order
number together with the email or phone it was placed with -- the same check
`/order/lookup` already used, with the same rate limit.

What is deliberately missing is the obvious fourth: matching the account's
email against the order's. Nothing verifies either address. Matching them
would mean anybody who signs up with `someone@example.com` inherits that
person's order history, which is a serious disclosure dressed up as a
convenience. `attachReceiptOrders()` therefore only ever claims orders whose
`customerId` is null and which this browser can already prove it holds, and
`claimOrderForMember()` refuses an order that is already in another account.

### The customer's timeline is not the admin's

The first version of the portal's order page rendered `OrderEvent` rows, which
is what the admin screen does. Those rows quote staff names and internal notes
-- "rang customer, no answer", "held for stock" -- and they are written for the
shop. `timelineOf()` derives the customer's view from the order's own
timestamps instead: placed, shipped, delivered, cancelled, paid. Same facts,
none of the shop's private remarks.

Order reads are scoped in the `WHERE` clause (`{ number, customerId }`), never
read and then checked. A missing row and somebody else's row come back
identically, so the portal cannot be used to discover that an order number
exists.

### Closing an account ends it now, not at the next sign-in

`requireMember()` re-reads `isActive` and `sessionEpoch` on every request, so
`/admin/customers` closing an account logs that person out mid-session. There
is no delete: an order's delivery details are a snapshot on the order and the
shop has to keep what it sold and where it went. There is no "sign in as"
either, and no password reset -- a reset needs a mailbox somebody has proved
they own, which this shop has no way to establish.

### The Proxy's second half, and why it is simpler than the first

`/account` gets the same optimistic cookie-presence redirect as `/admin`, for
the same reason: a prerendered shell is flushed before the page component
runs, so a `redirect()` thrown in the page cannot set the status of a response
that has already started, and a visitor with scripting off would be left
looking at a shell.

What it does **not** have is a redirect-if-signed-in rule on the sign-in page,
and that absence is the whole of why the admin's `?expired=` handshake has no
counterpart here. A stale member cookie simply gets past the check,
`requireMember()` refuses it, and the visitor lands on the sign-in form --
which is where they were going anyway.

#### Gotcha: `cookies.has()` is true for a cookie that was just cleared

Signing out sends `member_session=; Max-Age=0`. A browser drops the cookie on
receiving that, but a request that carries the empty cookie anyway still
satisfies `request.cookies.has(name)`, and the optimistic check waved it
through to a page whose shell had already flushed -- so the harness, whose
cookie jar had kept the empty value exactly as a crafted client would, got a
streamed 200 where it expected a 307. Both ends were wrong and both were
fixed: the Proxy asks for a non-empty `.value`, and the jar forgets a cookie
set to nothing. An empty cookie is no cookie.

### Tracking is three columns written together

`trackingCarrier`, `trackingNumber` and `trackingUrl` are set in one update by
`setOrderTracking()`, because a number with no carrier and a carrier with no
number are both useless to the person reading them, and clearing the form
clears all three. The URL is validated like any other outbound link and
rendered `rel="nofollow noopener"`: it is the courier's site, not the shop's.
The `OrderEvent` it records says tracking was added, without quoting the
number -- the order already holds it, and the history is read by more people
than the order is.

The shop is not integrated with any courier. This is the number the courier
gave, passed on to the customer and into the shipped email, which is what a
cash-on-delivery shop actually has.

## Guest or account, asked at checkout

A signed-out shopper arriving at `/checkout` with something in the cart is
asked how they want to order before the delivery form is rendered at all.
Three decisions shape it, and all three are easy to get wrong.

**The answer lives in the URL, not in a cookie or in React state.**
`/checkout?as=guest` is the whole of it. A cookie would be state that outlives
the decision it records -- it would need clearing when the order is placed,
when the cart empties, and when somebody signs in later, and a stale one would
skip a question that should have been asked. React state would not survive the
POST at all. The URL survives a reload, a bookmark and the back button, costs
nothing to clear, and works with scripting off, which is the standing rule
here.

It also survives the thing that would otherwise break it. The rendered form
carries `action=""`, which a browser reads as "post to this URL, query string
included". So when a field fails validation the response re-renders at
`/checkout?as=guest` and the shopper gets their form back with the errors on
it. Had the answer lived anywhere else, a mistyped email would have thrown
them back to the question -- which is the kind of bug nobody finds until a
customer gives up.

**Guest is the loud half.** The guest button is the filled one and the account
sits beside it as an offer. This shop has never required an account to buy
(see the member portal above), and the single most expensive place to start
looking like it does is the screen where the money is. The question exists to
be answered in one click, not to recruit.

**Signing in comes back.** `?next=checkout` rides to the sign-in and sign-up
pages, into a hidden `next` field on the form, and `landing()` in
`account/actions.ts` turns it into a destination. It is a flag with exactly
one legal value -- the literal `"checkout"` -- and anything else falls through
to the portal.

That is deliberate, and it is the whole defence. The usual shape of this
feature puts a path in `next` and sanitises it on the way out, which is how
open redirects happen: `//evil.example` is a protocol-relative URL that passes
a `startsWith("/")` check, `/\evil.example` is treated as `//` by several
browsers, and an encoded `%2F%2F` passes anything that checks before
decoding. None of that reaches a comparison against one word. The harness
tries all three.

A member never sees the question. Neither does anyone whose cart is empty or
whose order is over a limit -- those panels come first, because "your cart is
empty" is a more useful answer than "guest or account?".

The sign-in and sign-up pages read `?next=checkout` inside a `<Suspense>`
boundary, for the usual reason: both are otherwise part of the static shell,
and reading `searchParams` in the page body would make the whole page dynamic.

## Bulk pricing

A product can have up to five quantity breaks (`PriceBreak`: "50 or more, 10%
off"), set on the Bulk pricing card of its Variants tab. A percentage rather
than a price, so one row holds for every variant whatever each one costs.

- **The rule is two functions** in `lib/price-breaks.ts`, with no imports so
  the product page's client form can use them: `breakFor(qty, breaks)` and
  `priceAfter(priceMinor, step)`.
- **The cart applies it, and nothing else does.** `getCart()` adds up what can
  ship of each product across all of its lines -- fifty shirts in four sizes
  are one run of fifty -- and prices every line of that product at the break
  the total has earned. Checkout and `placeOrder()` already take their figures
  from the cart, and the quote fingerprint carries `unitPriceMinor`, so a
  break that changes between the page and the button is caught like any
  other price change. The order line stores the price actually charged.
- **The product page shows the same arithmetic** for the quantity being typed
  (`BulkPrices`). It cannot see the cart, so what it shows is the most that
  quantity will cost: other lines of the product can only lower it.
- **The table has to make sense as a whole** (`PriceBreaksSchema`): read in
  quantity order, each break takes more off than the one before, or ordering
  more would cost more per unit.

Listing cards, structured data and the product's price range keep the list
price: a break is a property of an order, not of the product.

## Quote requests

The job the catalogue cannot price -- a custom size, a large quantity, a
product that is not listed -- is asked for in words. `/p/custom-quote` is an
ordinary CMS page, and `p/[slug]/page.tsx` puts `QuoteForm` under its text
when the slug is the one `QUOTE_HREF` points at, so the shop still owns the
wording above the form.

- **One write, in `lib/quotes.ts`.** `createQuoteRequest()` holds the budget,
  the artwork and the insert; the action only reads the form. The form is
  public, so it is budgeted three ways (per caller when a trusted proxy names
  one, per phone number, and for everybody together), and it carries a box no
  person sees: a script that fills it is thanked and nothing is saved.
- **The artwork is an `Artwork` row**, saved by the same `saveArtwork()` as a
  cart upload. `sweepOrphanArtwork()` therefore has to know a quote can be the
  only thing pointing at a file (`quotes: { none: {} }`), and deleting a
  request deletes its file. Both admin downloads -- an order's print and a
  quote's attachment -- go through `artworkDownload()` in `lib/artwork.ts`.
- **The answer is not given here.** `/admin/quotes` shows who asked and how to
  reach them; the shop replies by phone or email and marks the request
  answered (`answeredAt`), which is all the table records. A waiting request
  is the first row of the dashboard's "Needs attention".
- **The shop is told by email** when mail is on and `mail.notifyAddress` is
  set -- the address that already gets a copy of each new order. The customer
  is not emailed: the form does not require an address.

The table was added by a hand-written migration, like `ActivityLog`, because
of the table-name case on the live server.

## One truth about money, on two customer screens

The same order is shown to a customer in two places -- the receipt at
`/order/[number]`, which is all a guest ever gets, and the order detail inside
the member portal. They disagreed.

The receipt printed **"Due on delivery"** unconditionally: it never read
`paymentStatus`, although `getOrderReceipt()` had been selecting it all along.
So once the courier handed the cash over and the shop pressed "Record cash
collected", the customer's only view of their order still told them they owed
the full amount, while the portal -- the same order, a different page -- said
"Paid". In a shop where an account is optional by design, the wrong one of
those is the one most customers see.

`totalLabel()` in `components/store/order-progress.tsx` is now the single
answer, used by both screens, and the receipt carries a payment badge and a
payment block to match the portal. Refunded gets its own word rather than
falling back to "due", which would be the same bug pointed the other way:
asking somebody to pay again for an order they have been refunded for.

The lesson is the one that keeps recurring with denormalised reads: a field
being *fetched* is not a field being *shown*, and nothing fails loudly when a
page quietly ignores one.

## Withdrawing a refund

`setOrderPayment()` used to treat `REFUNDED` as terminal -- `REFUNDED: []`.

That is defensible as a model of money and indefensible as a model of a
button. "Mark refunded" sits one click from "Record cash collected" on the
same row of the order screen. It does have a confirm dialog, but a confirm
dialog is a speed bump, not an undo: press through it and the order said the
money had gone back, the shop's takings were wrong, and there was nothing in
the UI able to say otherwise.

So `REFUNDED -> PAID` is legal now. It is not a fourth kind of money movement,
it is the correction for a mis-click, and it is written that way:

- the history keeps **both** entries, the refund and the withdrawal, because
  the point is to be able to see that it happened rather than to erase it;
- `paidAt` is not re-stamped, since the cash was collected when it was
  collected and a correction made on Tuesday should not claim the courier
  called round again.

## Gotcha: the `no-js` trick is a hydration mismatch by design

The root layout renders `<html className="no-js ...">` and an inline script
removes the class the moment scripting is available, which is what lets CSS
treat "no JavaScript" as "no animation" rather than "no page". That script
runs before React hydrates, so the className React is holding no longer
matches the DOM it finds, and React reports a hydration mismatch on **every
page** -- an overlay error in dev, a console error in production.

`suppressHydrationWarning` on that one element is the documented answer for
exactly this case. It covers the `<html>` element only; a real mismatch
anywhere inside still reports.

It went unnoticed for eight phases because the harnesses are HTTP clients with
no JavaScript: nothing hydrates, so nothing complains. It only appears when a
real browser loads a page, where `next dev` forwards it to the terminal as a
`[browser]` line -- which is worth grepping for after any session where
somebody actually clicked around.

## Gotcha: a checkbox left out of a form replay reads as unchecked

The harnesses submit a rendered form by collecting its `<input>` values and
posting them back. `<textarea>` and `<select>` are not inputs, so a replay has
to supply those explicitly -- that much was already known. The sharper edge is
the checkbox: an unchecked box sends nothing, so a Server Action can only read
"absent" as false, and a replay that omits a box the form carries silently
turns that setting off.

Adding `trackInventory` to the product form broke a cache-invalidation test in
exactly that way: the section replays the details form to rename a product, did
not know about the new box, and quietly made a seeded product made-to-order.
The symptom appeared two sections later as a cleanup check. When a form grows a
checkbox, every replay of that form has to grow with it -- and a cleanup check
that asserts the seeded state ("no product is left made-to-order or capped") is
what catches the ones that were missed.

## Gotcha: in dev, a post-action re-render can lose its dynamic hole

The cookies invariant documented above is not only noise in the log. When the
component inside the `<Suspense>` boundary reads cookies -- as `CartBody`,
`CheckoutBody` and the header badge all do -- the invariant can take the hole
down with it, and the POST response then carries only the prerendered shell.
Measured on the same build, same request, `next dev` versus `next start`:

| POST to `/checkout`      | `next dev`        | `next start` |
| ------------------------ | ----------------- | ------------ |
| validation errors        | partially present | fully        |
| empty-cart panel         | missing           | present      |

So a harness must not read a Server Action's outcome out of the POST body on
these routes, however reasonable that looks: it passes in production and fails
in dev, or the other way round. Assert the database facts, which are the same
either way, and assert page text on a fresh GET. Two checks in section 13 were
written the wrong way round first and failed on dev while the behaviour they
were testing was correct.
