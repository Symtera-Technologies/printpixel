# Print Pixel

An online print shop with its own admin, built on Next.js 16 and MySQL.
Customers choose a product, upload their artwork, see it on the product, and
order without an account. Payment is cash on delivery: there is no payment
gateway.

It is built on a general storefront ("ecomm") and keeps that app's cart,
checkout, member portal and admin. What Print Pixel adds is the print work
itself and the design.

## What makes it a print shop

- **Every product is printed to order.** `Product.trackInventory` is off, so
  nothing sells out and no stock is reserved or decremented.
- **Minimum order quantity** per product (`Product.minOrderQty`): 100 business
  cards, 10 T-shirts, 1 banner. The product page, the cart and `placeOrder()`
  all refuse a line below it. Prices are per piece.
- **Mockups and print areas.** A product names a built-in mockup
  (`src/lib/mockups.ts`: T-shirt, mug, box, card, sheet, banner ...) and owns
  `PrintArea` rows, the places artwork may go on each side. A T-shirt offers
  left chest, centre chest or full front, and the same idea on the back; a mug
  has one position and offers no choice.
- **Artwork upload.** PNG, JPEG or WebP, up to 15 MB a file. The original is
  kept untouched under `storage/` for the press and is only ever handed to a
  signed-in admin; a WebP preview is served at `/media/artwork/...` and drawn
  on the mockup in the product page, cart, receipt and admin order. A cart line
  carries at most one print per side, and a note to the print room.
- **No product photos.** The catalogue draws each product from its mockup
  (`<MockupView>`), so a product needs no image to be listed.
- **The design** is the press itself: a black sheet, paper-white type and the
  three process inks, square corners, crop marks, CSS 3D. The approved
  prototype is `docs/static-home/`; the site plan is
  `docs/Print_Services_Website_Plan.md`.

## What is in it

| Area | Routes |
| ---- | ------ |
| Storefront | `/`, `/products`, `/category/[slug]`, `/products/[slug]`, `/sale`, `/brand/[slug]`, `/p/[slug]` |
| Buying | `/cart`, `/checkout`, `/order/[number]`, `/order/lookup` |
| Account | `/account` and its pages (optional; ordering never requires one) |
| Admin | `/admin`: products, categories, orders, customers, pages, settings, users and more |
| Media | `/media/*` serves uploaded images and artwork previews from disk |
| Crawlers | `/robots.txt`, `/sitemap.xml`, `/llms.txt` |

Rules inherited from the base app that still hold:

- **Money** is an integer number of minor units (paisa) everywhere. Never a
  float.
- **Variants** carry the price. A product is a container; what someone buys is
  a variant generated from option axes (size × colour, paper × finish × sides).
- **Progressive enhancement**: every form works with JavaScript off. The live
  mockup preview is an enhancement on a form that still submits without it.
- **Filters, sorting and paging** are a GET form and plain links, so every
  view is a cacheable URL. Filtered and sorted views are `noindex, follow`;
  each real page of products is canonical to itself.
- **Search engines and assistants** are served from the catalogue: titles,
  breadcrumbs, `Product` markup (with the minimum quantity), the sitemap and
  `/llms.txt` are generated from the same rows the pages render. Nothing
  states a fact the shop has not entered.
- **Cash on delivery** is the only payment method, which is why orders have
  unit limits and an optional value ceiling (`limits.*` settings).

`docs/architecture.md` is the long form of the base app: why the cache is
shaped the way it is, how checkout locks rows, how receipt access works
without accounts. Read it before changing anything structural. It predates
Print Pixel, so it does not describe minimums, mockups or artwork.

`AGENTS.md` exists because this Next.js version differs from what a model is
likely to remember; the authoritative docs are in `node_modules/next/dist/docs`.

## Running it

Requires Node 22+ and a MySQL 8 server you can create a database on.

```bash
cp .env.example .env     # then edit it: DB credentials, SESSION_SECRET,
                         # SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD
npm install
npm run db:migrate       # creates the schema
npm run db:seed          # the catalogue, the pages, settings and an admin
npm run dev              # http://localhost:3000
```

### What the seed creates

`npm run db:seed` builds the catalogue from section 2 of the site plan: five
categories, 29 products with their options, minimum quantities, mockups and
print areas, and the ten information pages (`/p/how-it-works`,
`/p/artwork-help`, `/p/faqs`, `/p/shipping`, `/p/returns`, `/p/custom-quote`,
`/p/about`, `/p/contact`, `/p/privacy`, `/p/terms`).

Three things about it are deliberate:

- **Prices and the delivery charge are demo figures.** Set real ones at
  `/admin/products` and `/admin/settings` before taking an order.
- **No contact details are seeded**: no email, phone, WhatsApp number, address
  or social links, because none were known. The pages send customers to "the
  contact details in the footer", so enter them at `/admin/settings`.
- **No reviews, testimonials, brands or customers are invented.**

It **deletes every order, cart, product, page, setting and admin account
first**. Run it on a new install; never on a shop that has taken an order.

It prints the admin email it created, as an **owner** account. The password
comes from `SEED_ADMIN_PASSWORD` in `.env`. Both that and `SEED_ADMIN_EMAIL`
are required, and the seed refuses to run without them rather than falling
back to a value that would be committed here. Sign in at `/admin/login`, then
add colleagues at `/admin/users`.

`npm run db:seed:orders` adds about three months of invented `DEMO-` orders so
the admin reports have something to draw. It only ever adds. The lines carry
no artwork.

### Deploying

A first install that wants the catalogue runs `db:seed` once, on an empty
database. After that, and on any install that should keep its data, use
`db:bootstrap`: it only creates the first owner and the uploads directory,
changes nothing that already exists, and is safe to re-run on every release.

```bash
npm ci
npm run build
npm run db:deploy        # apply migrations
npm run db:bootstrap     # first owner (SEED_ADMIN_EMAIL/PASSWORD), uploads dir
npm run preflight        # refuses to pass on a misconfigured deploy
npm start
```

`scripts/deploy.sh` is that sequence as a release script: it refuses a dirty
or diverged checkout, migrates before building (the build prerenders pages
that read the database), and stops on `preflight` before restarting, so a bad
release leaves the running version serving. `APP_DIR`, `BRANCH`, `PORT`,
`PM2_NAME` and `SERVICE_NAME` override its defaults; check them against your
server before the first run.

`npm run build` asks the database before it prerenders. A host that builds in
its own container often cannot reach it from there; the build then says why
and goes on without prerendering, and the running app renders each page on
request. Nothing is lost but the head start, and the log names the cause.

cPanel shared hosting cannot build or install anything, so it takes another
route: `npm run package:cpanel` builds the shop here and packs it, with its
uploads and its data, to upload. The steps are in `docs/deploy-cpanel.md`.

`npm run preflight` fails on an unset or loopback `SITE_URL`, a short or
missing `SESSION_SECRET`, an unapplied migration, a database with no active
owner, a mail sink still writing to the log and an unwritable uploads
directory. It warns when no contact details are set.

Three things the app cannot check for itself:

- **Serve it over HTTPS behind one reverse proxy.** Session cookies are
  `Secure` in production. Set `TRUSTED_PROXY_HOPS` to the number of proxies
  (see `.env.example`), and set the response headers there.
- **One instance.** The rate limiter is in-process memory and uploads are on
  local disk.
- **Back up two things**: the database *and* `storage/`, which holds product
  images and every customer's original artwork, outside this repository.

`.env` is not committed. `SESSION_SECRET` signs the admin session and the
order-receipt cookies, and the key that encrypts the stored SMTP password is
derived from it, so changing it signs everybody out and means the mail
password has to be typed in again at `/admin/settings`.

### Scripts

| Script | Does |
| ------ | ---- |
| `npm run dev` / `build` / `start` | Next.js, with Turbopack in dev |
| `npm run typecheck` / `lint` | `tsc --noEmit`, `eslint` |
| `npm run db:migrate` / `db:deploy` | migrate in dev / apply in production |
| `npm run db:seed` | wipe, then build the Print Pixel catalogue |
| `npm run db:seed:orders` | add invented demo orders for the reports |
| `npm run db:bootstrap` | first owner + uploads dir, additive and idempotent |
| `npm run preflight` | pre-deploy environment and database checks |
| `npm run package:cpanel -- https://domain` | pack the built shop, its uploads and its data for cPanel hosting |
| `npm run db:studio` | Prisma Studio |
| `npm run test:unit` | the unit tests; no server needed |

## Tests

`npm run test:unit` runs the pure-function tests in `tests/unit/` and needs
no server.

The HTTP harnesses in `tests/` (`test:store`, `test:admin`, `test:images`,
`test:import`) **have not been adapted to Print Pixel.** They were written
against the base app's demo shop and assert on its products, its stock and a
cart with no minimums or artwork. Expect them to fail, and do not read a
failure, or a pass, as a statement about this shop until they are rewritten.

## Stack

Next.js 16.4 (App Router, Cache Components, Turbopack), React 19.3,
TypeScript, Tailwind 4, Prisma 7 with the MariaDB driver adapter, MySQL 8,
zod 4, jose, bcryptjs, sharp, GSAP.

## Not included

A payment gateway, an online quote form (`/p/custom-quote` explains how to
ask), proof approval inside the site, bulk price breaks, coupons,
multi-currency, and anything that needs a background worker.
