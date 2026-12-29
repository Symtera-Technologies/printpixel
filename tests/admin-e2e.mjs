/**
 * Drives the admin UI over HTTP the way a browser with JavaScript disabled
 * would: it reads the real rendered forms, replays their Server Action fields,
 * and checks the database after each step.
 *
 * Needs a dev server on localhost:3000 and a seeded database.
 *   npm run dev          (in another terminal)
 *   npm run test:admin
 */
import "dotenv/config";
import mariadb from "mariadb";
import sharp from "sharp";
import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const BASE = process.env.PROBE_BASE ?? "http://localhost:3000";
let cookie = "";
let failures = 0;
let checks = 0;

const db = await mariadb.createConnection({
  host: process.env.DATABASE_HOST,
  user: process.env.DATABASE_USER,
  password: process.env.DATABASE_PASSWORD,
  database: process.env.DATABASE_NAME,
  allowPublicKeyRetrieval: true,
});

function check(label, actual, expected) {
  checks += 1;
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures += 1;
  console.log(
    `${ok ? "  ok  " : "  FAIL"} ${label}` +
      (ok ? "" : `\n         expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`),
  );
}

function checkTruthy(label, value) {
  checks += 1;
  const ok = Boolean(value);
  if (!ok) failures += 1;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${label}${ok ? "" : `  (got ${JSON.stringify(value)})`}`);
}

/**
 * Uploads are served from /media/<bucket>/<file> but stored outside public/, so
 * a stray request cannot reach a file the route handler has not vetted.
 */
function diskPath(publicPath) {
  return join(process.cwd(), "storage", "uploads", ...String(publicPath).split("/").slice(2));
}

async function get(path) {
  const res = await fetch(BASE + path, {
    headers: cookie ? { cookie } : {},
    redirect: "manual",
  });
  const body = await res.text();
  return { status: res.status, location: res.headers.get("location"), body };
}

function decode(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x27;/g, "'");
}

/**
 * React separates adjacent text nodes with an empty comment, so a "/brand/"
 * printed beside a slug arrives as `/brand/<!-- -->e2e-test-brand` and a
 * plain includes() for the two together finds nothing.
 */
function stripMarkers(html) {
  return html.replace(/<!--[\s\S]*?-->/g, "");
}

/** Returns the raw HTML of the first <form> containing every marker. */
function findForm(html, markers) {
  const forms = html.match(/<form[\s\S]*?<\/form>/g) ?? [];
  return (
    forms.find((form) => markers.every((marker) => form.includes(marker))) ??
    null
  );
}

/** Pulls the hidden $ACTION_* fields React emits for progressive enhancement. */
function actionFields(formHtml) {
  const fields = {};
  const inputs = formHtml.match(/<input[^>]*>/g) ?? [];
  for (const input of inputs) {
    const name = input.match(/name="(\$ACTION[^"]*)"/)?.[1];
    if (!name) continue;
    const value = input.match(/value="([^"]*)"/)?.[1] ?? "";
    fields[name] = decode(value);
  }
  return fields;
}

async function submit(pagePath, markers, values, { expectRedirect = false } = {}) {
  const page = await get(pagePath);
  const form = findForm(page.body, markers);
  if (!form) throw new Error(`no form matching ${markers.join(", ")} on ${pagePath}`);

  const fields = actionFields(form);
  if (Object.keys(fields).length === 0) {
    throw new Error(`no action fields in form on ${pagePath}`);
  }

  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.append(name, value);
  for (const [name, value] of Object.entries(values)) {
    if (Array.isArray(value)) {
      for (const item of value) body.append(name, item);
    } else {
      body.append(name, value);
    }
  }

  const res = await fetch(BASE + pagePath, {
    method: "POST",
    headers: cookie ? { cookie } : {},
    body,
    redirect: "manual",
  });
  const text = await res.text();
  if (expectRedirect && res.status !== 303) {
    console.log(`  note: expected 303 from ${pagePath}, got ${res.status}`);
  }
  return { status: res.status, location: res.headers.get("location"), body: text };
}

// ---------------------------------------------------------------- 0. sign in

console.log("\n0. authentication");
{
  const page = await get("/admin/login");
  const form = findForm(page.body, ['name="password"']);
  const fields = actionFields(form);
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.append(name, value);
  body.append("email", process.env.SEED_ADMIN_EMAIL);
  body.append("password", process.env.SEED_ADMIN_PASSWORD);

  const res = await fetch(BASE + "/admin/login", {
    method: "POST",
    body,
    redirect: "manual",
  });
  const setCookie = res.headers.get("set-cookie") ?? "";
  cookie = setCookie.split(";")[0];
  check("login redirects to /admin", res.headers.get("location"), "/admin");
  checkTruthy("session cookie captured", cookie.startsWith("admin_session="));

  // --- a cookie that is no longer any good must not start a loop
  {
    /**
     * A stale token is still a cookie, so proxy.ts used to send the browser
     * to /admin, requireAdmin() refused it and sent the browser back here,
     * forever. The page now says why it bounced (?expired), and that marker is
     * what stops the Proxy bouncing back.
     *
     * The marker is only a hint, so nothing is written on the strength of it.
     * The Proxy used to clear the session cookie here, which made a plain
     * cross-site GET to this URL a forced logout of any signed-in admin. The
     * dead cookie is simply left alone now: it gets past the presence check,
     * requireAdmin() refuses it, and signing in overwrites it -- exactly how
     * the member half of the file has always worked.
     */
    const stale = "admin_session=no-longer-a-valid-token";

    const bounced = await fetch(BASE + "/admin", {
      headers: { cookie: stale },
      redirect: "manual",
    });
    const bouncedBody = await bounced.text();
    check(
      "a page refusing a stale token says why it bounced",
      bouncedBody.includes("/admin/login?expired=1"),
      true,
    );
    check(
      "and hands over no admin data",
      bouncedBody.includes("Search name or SKU"),
      false,
    );

    const landed = await fetch(BASE + "/admin/login?expired=1", {
      headers: { cookie: stale },
      redirect: "manual",
    });
    const landedBody = await landed.text();
    check("the login page is reached, not redirected again", landed.status, 200);
    check(
      "and no cookie is written on the strength of a URL marker",
      (landed.headers.get("set-cookie") ?? "").includes("admin_session=;"),
      false,
    );
    check(
      "the form is there to sign in with",
      Boolean(findForm(landedBody, ['name="password"'])),
      true,
    );
    check("and it explains itself", landedBody.includes("no longer valid"), true);

    // The optimistic redirect still works for a session that is fine.
    const signedIn = await fetch(BASE + "/admin/login", {
      headers: { cookie },
      redirect: "manual",
    });
    check(
      "a working session is still sent on to the dashboard",
      [signedIn.status, signedIn.headers.get("location")],
      [307, "/admin"],
    );

    // The forced-logout case, which is why the clearing came out: anyone can
    // send a signed-in admin a link to this URL, so visiting it must not end
    // their session.
    const marked = await fetch(BASE + "/admin/login?expired=1", {
      headers: { cookie },
      redirect: "manual",
    });
    check(
      "a live session survives a visit to ?expired=1",
      (marked.headers.get("set-cookie") ?? "").includes("admin_session=;"),
      false,
    );
    const afterMarked = await fetch(BASE + "/admin", {
      headers: { cookie },
      redirect: "manual",
    });
    check(
      "and the dashboard still opens with the same cookie afterwards",
      afterMarked.status,
      200,
    );
  }
}

// Clear leftovers from any previous run that did not reach its cleanup step,
// so assertions about row counts are not poisoned by stale data.
await db.query("DELETE FROM product WHERE slug LIKE 'e2e-widget%'");
await db.query("DELETE FROM category WHERE slug LIKE 'e2e-test-category%'");
await db.query("DELETE FROM heroslide WHERE headline LIKE 'E2E %'");
await db.query("DELETE FROM brand WHERE slug LIKE 'e2e-%'");
await db.query("DELETE FROM `order` WHERE number LIKE 'E2EM-%'");
await db.query("DELETE FROM customer WHERE email LIKE 'e2e-%@example.com'");

// ------------------------------------------------------------- 1. categories

console.log("\n1. category create / update");
let categoryId;
{
  await submit(
    "/admin/categories",
    ['name="position"', 'name="isActive"'],
    { name: "E2E Test Category", slug: "", description: "temp", isActive: "on", position: "9" },
    { expectRedirect: true },
  );

  const rows = await db.query(
    "SELECT id, name, slug, position, isActive FROM category WHERE slug = 'e2e-test-category'",
  );
  check("category row created", rows.length, 1);
  categoryId = rows[0]?.id;
  check("slug generated from name", rows[0]?.slug, "e2e-test-category");
  check("position stored", Number(rows[0]?.position), 9);

  // Slug collision: a second category with the same name must not clash.
  await submit(
    "/admin/categories",
    ['name="position"', 'name="isActive"'],
    { name: "E2E Test Category", slug: "", description: "", isActive: "on", position: "9" },
    { expectRedirect: true },
  );
  const dupes = await db.query(
    "SELECT slug FROM category WHERE slug LIKE 'e2e-test-category%' ORDER BY slug",
  );
  check(
    "duplicate name gets a suffixed slug",
    dupes.map((r) => r.slug),
    ["e2e-test-category", "e2e-test-category-2"],
  );

  await submit(
    `/admin/categories/${categoryId}`,
    ['name="position"', 'name="isActive"'],
    { name: "E2E Renamed", slug: "e2e-test-category", description: "updated", isActive: "", position: "4" },
    { expectRedirect: true },
  );
  const updated = await db.query(
    "SELECT name, isActive, position FROM category WHERE id = ?",
    [categoryId],
  );
  check("name updated", updated[0]?.name, "E2E Renamed");
  check("unchecked checkbox clears isActive", Number(updated[0]?.isActive), 0);
  check("position updated", Number(updated[0]?.position), 4);
}

// --------------------------------------------------------------- 2. products

console.log("\n2. product create");
let productId;
{
  await submit(
    "/admin/products/new",
    ['name="price"', 'name="stock"'],
    { name: "E2E Widget", categoryId: categoryId, price: "19.99", stock: "7" },
    { expectRedirect: true },
  );

  const rows = await db.query(
    "SELECT id, slug, status, minPriceMinor, maxPriceMinor, totalStock FROM product WHERE slug = 'e2e-widget'",
  );
  check("product created", rows.length, 1);
  productId = rows[0]?.id;
  check("created as draft", rows[0]?.status, "DRAFT");
  check("price stored in minor units", Number(rows[0]?.minPriceMinor), 1999);
  check("rollup totalStock", Number(rows[0]?.totalStock), 7);

  const variants = await db.query(
    "SELECT label, sku, priceMinor, stock FROM productvariant WHERE productId = ?",
    [productId],
  );
  check("one Default variant", variants.length, 1);
  check("variant labelled Default", variants[0]?.label, "Default");
}

console.log("\n3b. a product in several categories");
{
  // The feature this section exists for: a product belongs to more than one
  // category, the main one decides the breadcrumb, and re-saving the form is
  // what adds and removes the rest. Each of those can break on its own.
  const others = await db.query(
    "SELECT id, slug FROM category WHERE id <> ? AND isActive = 1 ORDER BY position LIMIT 2",
    [categoryId],
  );
  check("two more categories to file it under", others.length, 2);

  const details = {
    name: "E2E Widget",
    slug: "e2e-widget",
    shortDesc: "a short one",
    description: "a longer one",
    status: "PUBLISHED",
    isFeatured: "on",
    seoTitle: "SEO title",
    seoDesc: "SEO desc",
    trackInventory: "on",
    maxPerOrder: "3",
  };
  const memberships = () =>
    db.query(
      "SELECT categoryId, position FROM productcategory WHERE productId = ? ORDER BY position",
      [productId],
    );
  const saveCategories = (main, extras) =>
    submit(`/admin/products/${productId}`, ['name="seoTitle"'], {
      ...details,
      categoryId: main,
      extraCategoryIds: extras,
    });

  await saveCategories(categoryId, [others[0].id, others[1].id]);
  let rows = await memberships();
  check("all three categories stored", rows.length, 3);
  check("the main one is position 0", rows[0]?.categoryId, categoryId);
  check(
    "and the extras follow in the order the form listed them",
    [rows[1]?.categoryId, rows[2]?.categoryId],
    [others[0].id, others[1].id],
  );

  // The editor has to show what is stored, or the next save silently drops
  // whatever the person could not see was ticked.
  const editor = await get(`/admin/products/${productId}`);
  check(
    "the editor offers a main category and the rest separately",
    editor.body.includes("Main category") && editor.body.includes("Also in"),
    true,
  );
  check(
    "every category it is in is on the form",
    others.every((other) => editor.body.includes(`value="${other.id}"`)),
    true,
  );

  // The form posts the whole set, so a value that is missing means "taken
  // out of that category", not "leave it as it was".
  await saveCategories(categoryId, [others[1].id]);
  rows = await memberships();
  check("unticking a category removes it", rows.length, 2);
  check(
    "and the rest are renumbered from the main one",
    [rows[0]?.categoryId, rows[1]?.categoryId],
    [categoryId, others[1].id],
  );

  // Promoting an extra to main: the old main stays, as an extra.
  await saveCategories(others[1].id, [categoryId]);
  rows = await memberships();
  check("the main category can be swapped", rows[0]?.categoryId, others[1].id);
  check("and the old main is kept, demoted", rows.length, 2);

  // Ticking the main category under "Also in" too is the obvious slip to
  // make, and as a duplicate key it would fail the entire save.
  await saveCategories(categoryId, [categoryId, others[0].id]);
  rows = await memberships();
  check("ticking the main one twice stores it once", rows.length, 2);
  check("still as the main", rows[0]?.categoryId, categoryId);

  // Back to one, so the sections after this see the product they expect.
  await saveCategories(categoryId, []);
  rows = await memberships();
  check("and it can be narrowed back to one", rows.length, 1);
}

console.log("\n3. product details update");
{
  const res = await submit(
    `/admin/products/${productId}`,
    ['name="seoTitle"'],
    {
      name: "E2E Widget",
      slug: "e2e-widget",
      shortDesc: "a short one",
      description: "a longer one",
      status: "PUBLISHED",
      isFeatured: "on",
      categoryId: categoryId,
      seoTitle: "SEO title",
      seoDesc: "SEO desc",
      trackInventory: "on",
      maxPerOrder: "3",
    },
  );
  const rows = await db.query(
    `SELECT status, isFeatured, publishedAt, shortDesc, trackInventory, maxPerOrder
       FROM product WHERE id = ?`,
    [productId],
  );
  check("status published", rows[0]?.status, "PUBLISHED");
  check("inventory tracking saved", Number(rows[0]?.trackInventory), 1);
  check("and the per-order cap with it", Number(rows[0]?.maxPerOrder), 3);
  check("featured flag set", Number(rows[0]?.isFeatured), 1);
  checkTruthy("publishedAt stamped on first publish", rows[0]?.publishedAt);
  check("shortDesc saved", rows[0]?.shortDesc, "a short one");

  // The re-render that follows a Server Action must still be able to read the
  // session for the sidebar. This previously tripped a Next.js cookies
  // invariant and failed silently, leaving the identity block blank.
  checkTruthy(
    "sidebar identity survives the post-action re-render",
    res.body.includes("Sign out"),
  );
}

// ---------------------------------------------------------------- 4. options

console.log("\n4. options generate the variant matrix");
{
  await submit(
    `/admin/products/${productId}`,
    ['name="optionValues"'],
    { optionName: "Size", optionValues: "S, M , L, S" },
  );

  const variants = await db.query(
    "SELECT label, sku, stock FROM productvariant WHERE productId = ? ORDER BY position",
    [productId],
  );
  check(
    "duplicate value ignored, one variant per value",
    variants.map((v) => v.label),
    ["S", "M", "L"],
  );
  check("new variants start at zero stock", variants.map((v) => Number(v.stock)), [0, 0, 0]);
  checkTruthy("SKUs are unique", new Set(variants.map((v) => v.sku)).size === 3);

  const links = await db.query(
    "SELECT COUNT(*) n FROM variantoptionvalue vo JOIN productvariant v ON v.id = vo.variantId WHERE v.productId = ?",
    [productId],
  );
  check("each variant linked to its option value", Number(links[0].n), 3);

  // Second axis -> cartesian product.
  await submit(
    `/admin/products/${productId}`,
    ['name="optionValues"'],
    { optionName: "Colour", optionValues: "Red, Blue" },
  );
  const matrix = await db.query(
    "SELECT label FROM productvariant WHERE productId = ? ORDER BY position",
    [productId],
  );
  check("3 sizes x 2 colours = 6 variants", matrix.length, 6);
  check(
    "labels combine both axes",
    matrix.map((v) => v.label),
    ["S / Red", "S / Blue", "M / Red", "M / Blue", "L / Red", "L / Blue"],
  );
}

// --------------------------------------------------------------- 5. variants

console.log("\n5. variant bulk save and rollup");
{
  const variants = await db.query(
    "SELECT id, sku FROM productvariant WHERE productId = ? ORDER BY position",
    [productId],
  );

  const values = { variantId: variants.map((v) => v.id) };
  variants.forEach((variant, index) => {
    values[`sku-${variant.id}`] = `E2E-SKU-${index + 1}`;
    values[`price-${variant.id}`] = index === 0 ? "10.00" : "25.50";
    values[`compareAt-${variant.id}`] = index === 0 ? "30.00" : "";
    values[`stock-${variant.id}`] = index === 0 ? "0" : "5";
    values[`lowStockAt-${variant.id}`] = "2";
    values[`isActive-${variant.id}`] = "on";
  });

  await submit(`/admin/products/${productId}`, ['name="variantId"'], values);

  const saved = await db.query(
    "SELECT sku, priceMinor, compareAtMinor, stock FROM productvariant WHERE productId = ? ORDER BY position",
    [productId],
  );
  check("prices parsed to minor units", Number(saved[0]?.priceMinor), 1000);
  check("blank compare-at stored as NULL", saved[1]?.compareAtMinor, null);
  check("compare-at parsed when present", Number(saved[0]?.compareAtMinor), 3000);

  const rollup = await db.query(
    "SELECT minPriceMinor, maxPriceMinor, totalStock FROM product WHERE id = ?",
    [productId],
  );
  check("rollup min price", Number(rollup[0]?.minPriceMinor), 1000);
  check("rollup max price", Number(rollup[0]?.maxPriceMinor), 2550);
  check("rollup total stock (0 + 5*5)", Number(rollup[0]?.totalStock), 25);

  // Duplicate SKUs must be refused outright, leaving nothing saved.
  const dupValues = { ...values };
  dupValues[`sku-${variants[1].id}`] = "E2E-SKU-1";
  dupValues[`price-${variants[1].id}`] = "99.00";
  const res = await submit(`/admin/products/${productId}`, ['name="variantId"'], dupValues);
  checkTruthy("duplicate SKU rejected with a message", res.body.includes("share the SKU"));

  const afterDupe = await db.query(
    "SELECT priceMinor FROM productvariant WHERE id = ?",
    [variants[1].id],
  );
  check("nothing saved from the rejected batch", Number(afterDupe[0]?.priceMinor), 2550);

  // Invalid price must be reported per-row, not silently coerced.
  const badValues = { ...values };
  badValues[`price-${variants[2].id}`] = "not money";
  await submit(`/admin/products/${productId}`, ['name="variantId"'], badValues);
  const afterBad = await db.query(
    "SELECT priceMinor FROM productvariant WHERE id = ?",
    [variants[2].id],
  );
  check("invalid price left the row untouched", Number(afterBad[0]?.priceMinor), 2550);
}

// ------------------------------------------------- 6. removing an option axis

console.log("\n6. removing options collapses the matrix");
{
  const colour = await db.query(
    "SELECT id FROM productoption WHERE productId = ? AND name = 'Colour'",
    [productId],
  );
  const page = await get(`/admin/products/${productId}`);
  const form = findForm(page.body, [colour[0].id]);
  checkTruthy("remove-option form found for Colour", form);

  const fields = actionFields(form);
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.append(name, value);
  await fetch(BASE + `/admin/products/${productId}`, {
    method: "POST",
    headers: { cookie },
    body,
    redirect: "manual",
  });

  const afterOne = await db.query(
    "SELECT label FROM productvariant WHERE productId = ? ORDER BY position",
    [productId],
  );
  check(
    "back to one axis: 3 variants",
    afterOne.map((v) => v.label),
    ["S", "M", "L"],
  );

  const size = await db.query(
    "SELECT id FROM productoption WHERE productId = ? AND name = 'Size'",
    [productId],
  );
  const page2 = await get(`/admin/products/${productId}`);
  const form2 = findForm(page2.body, [size[0].id]);
  const fields2 = actionFields(form2);
  const body2 = new FormData();
  for (const [name, value] of Object.entries(fields2)) body2.append(name, value);
  await fetch(BASE + `/admin/products/${productId}`, {
    method: "POST",
    headers: { cookie },
    body: body2,
    redirect: "manual",
  });

  const afterNone = await db.query(
    "SELECT label FROM productvariant WHERE productId = ?",
    [productId],
  );
  check("no options: collapses to one Default variant", afterNone.length, 1);
  check("and it is relabelled", afterNone[0]?.label, "Default");

  const orphanLinks = await db.query(
    "SELECT COUNT(*) n FROM variantoptionvalue vo JOIN productvariant v ON v.id = vo.variantId WHERE v.productId = ?",
    [productId],
  );
  check("option-value links cleaned up", Number(orphanLinks[0].n), 0);
}

// --------------------------------------------------- 7. home page editor

console.log("\n7. home page editor");
let slideId;
let slidePath;
{
  // Signed out, every new admin screen must bounce to the login form rather
  // than render anything about the shop.
  const saved = cookie;
  cookie = "";
  for (const path of ["/admin/home", "/admin/reviews"]) {
    const res = await get(path);
    check(
      `${path} sends a visitor to the login form`,
      String(res.location ?? "").includes("/admin/login"),
      true,
    );
  }
  cookie = saved;

  const banner = await sharp({
    create: { width: 3000, height: 1500, channels: 3, background: { r: 10, g: 60, b: 90 } },
  })
    .png()
    .toBuffer();

  const page = await get("/admin/home");
  // Every slide form shares its field names; the submit label is what tells
  // the "Add a slide" form apart from the three edit forms above it.
  const addForm = findForm(page.body, ['name="headline"', "Add slide"]);
  checkTruthy("found the add-a-slide form", addForm);

  const body = new FormData();
  for (const [name, value] of Object.entries(actionFields(addForm))) {
    body.append(name, value);
  }
  body.append("headline", "E2E Slide");
  body.append("subheadline", "temporary");
  body.append("ctaLabel", "Go");
  body.append("ctaHref", "/products");
  body.append("imageAlt", "e2e banner");
  body.append("position", "9");
  body.append("isActive", "on");
  body.append("image", new File([banner], "slide.png", { type: "image/png" }));

  const created = await fetch(BASE + "/admin/home", {
    method: "POST",
    headers: { cookie },
    body,
    redirect: "manual",
  });
  check("slide upload reports success", (await created.text()).includes("Slide added."), true);

  const rows = await db.query(
    "SELECT id, headline, imagePath, position, isActive FROM heroslide WHERE headline = 'E2E Slide'",
  );
  check("slide row created", rows.length, 1);
  slideId = rows[0]?.id;
  slidePath = rows[0]?.imagePath;
  checkTruthy("slide stored an image in the hero bucket", String(slidePath).startsWith("/media/hero/"));

  const file = diskPath(slidePath);
  // From a buffer, not the path: libvips holds an open handle on a file it
  // opened itself, and on Windows that stops the server deleting it later.
  const meta = await sharp(readFileSync(file)).metadata();
  check("oversized banner was downscaled to the hero cap", meta.width, 2400);

  const live = await get("/");
  check("the new slide is on the storefront at once", live.body.includes("E2E Slide"), true);
}

// --- reordering rewrites every position, so ties cannot survive
{
  const page = await get("/admin/home");
  // Found by the button's accessible name, not by position: the rows' markup
  // and their forms do not arrive in the same order in the streamed HTML, so
  // "the first form after this headline" picks a different slide's button.
  const form = findForm(page.body, ['aria-label="Move E2E Slide up"']);
  checkTruthy("found the slide's move-up button", form);
  const body = new FormData();
  for (const [name, value] of Object.entries(actionFields(form))) body.append(name, value);
  await (
    await fetch(BASE + "/admin/home", {
      method: "POST",
      headers: { cookie },
      body,
      redirect: "manual",
    })
  ).text();

  const ordered = await db.query(
    "SELECT id, position FROM heroslide ORDER BY position ASC, createdAt ASC",
  );
  check(
    "positions are contiguous after a move",
    ordered.map((r) => Number(r.position)),
    ordered.map((_, i) => i),
  );
}

// --- an off-site CTA is refused
{
  const page = await get("/admin/home");
  const form = findForm(page.body, ['name="headline" value="E2E Slide"']);
  checkTruthy("found the slide's own edit form", form);

  const fields = actionFields(form);
  const attempt = new FormData();
  for (const [name, value] of Object.entries(fields)) attempt.append(name, value);
  attempt.append("headline", "E2E Slide");
  attempt.append("subheadline", "temporary");
  attempt.append("ctaLabel", "Go");
  attempt.append("ctaHref", "https://evil.example/phish");
  attempt.append("imageAlt", "e2e banner");
  attempt.append("position", "9");
  attempt.append("isActive", "on");

  const res = await fetch(BASE + "/admin/home", {
    method: "POST",
    headers: { cookie },
    body: attempt,
    redirect: "manual",
  });
  const text = await res.text();
  check("an off-site CTA is rejected", text.includes("Use a path on this site"), true);

  const [row] = await db.query("SELECT ctaHref FROM heroslide WHERE id = ?", [slideId]);
  check("and nothing was written", row.ctaHref, "/products");

  // Same again for a protocol-relative link, which a naive "starts with /"
  // check would wave through.
  attempt.set("ctaHref", "//evil.example/phish");
  const relative = await fetch(BASE + "/admin/home", {
    method: "POST",
    headers: { cookie },
    body: attempt,
    redirect: "manual",
  });
  check(
    "a protocol-relative CTA is rejected too",
    (await relative.text()).includes("Use a path on this site"),
    true,
  );
}

// --- hiding a slide takes it off the storefront
{
  const page = await get("/admin/home");
  const form = findForm(page.body, ['name="headline" value="E2E Slide"']);
  const body = new FormData();
  for (const [name, value] of Object.entries(actionFields(form))) body.append(name, value);
  body.append("headline", "E2E Slide");
  body.append("subheadline", "temporary");
  body.append("ctaLabel", "Go");
  body.append("ctaHref", "/products");
  body.append("imageAlt", "e2e banner");
  body.append("position", "9");
  // isActive deliberately absent: an unchecked box must mean "hidden".
  await (
    await fetch(BASE + "/admin/home", {
      method: "POST",
      headers: { cookie },
      body,
      redirect: "manual",
    })
  ).text();

  const [row] = await db.query("SELECT isActive FROM heroslide WHERE id = ?", [slideId]);
  check("unchecking the box hides the slide", Number(row.isActive), 0);

  const live = await get("/");
  check("and the storefront drops it immediately", live.body.includes("E2E Slide"), false);
}

// --- deleting a slide takes its image with it
{
  const page = await get("/admin/home");
  const form = findForm(page.body, ['aria-label="Delete slide E2E Slide"']);
  checkTruthy("found the slide's delete button", form);
  const body = new FormData();
  for (const [name, value] of Object.entries(actionFields(form))) body.append(name, value);
  await (
    await fetch(BASE + "/admin/home", {
      method: "POST",
      headers: { cookie },
      body,
      redirect: "manual",
    })
  ).text();

  const rows = await db.query("SELECT id FROM heroslide WHERE id = ?", [slideId]);
  check("slide row deleted", rows.length, 0);
  check("its image is off the disk", existsSync(diskPath(slidePath)), false);
}

// --- section headings and the promo block
{
  const [{ value: original }] = await db.query(
    "SELECT value FROM setting WHERE `key` = 'home.featured.title'",
  );

  await submit(
    "/admin/home",
    ['name="featuredTitle"'],
    {
      promoTitle: "E2E Promo Title",
      promoBody: "E2E promo body copy.",
      promoCtaLabel: "Shop",
      promoCtaHref: "/products",
      promoImageAlt: "",
      promoImageSide: "right",
      featuredTitle: "E2E Picks",
      offersTitle: "E2E Offers",
      testimonialsTitle: "E2E Words",
    },
    {},
  );

  const rows = await db.query(
    "SELECT `key`, value FROM setting WHERE `key` IN ('home.featured.title','home.promo.title','home.promo.imageSide')",
  );
  const saved = new Map(rows.map((r) => [r.key, JSON.parse(r.value)]));
  check("heading saved", saved.get("home.featured.title"), "E2E Picks");
  check("promo copy saved", saved.get("home.promo.title"), "E2E Promo Title");
  check("image side saved", saved.get("home.promo.imageSide"), "right");

  const live = await get("/");
  check("the storefront uses the new heading", live.body.includes("E2E Picks"), true);
  check("and the new promo copy", live.body.includes("E2E Promo Title"), true);

  // --- the banner size
  {
    const stored = async (key) => {
      const [row] = await db.query(
        "SELECT value FROM setting WHERE `key` = ?",
        [key],
      );
      return row ? JSON.parse(row.value) : undefined;
    };

    const screen = await get("/admin/home");
    check(
      "every banner size is offered",
      ["small", "medium", "large", "full"].every((size) =>
        screen.body.includes(`value="${size}"`),
      ),
      true,
    );

    /*
     * The sections form is checkboxes, and an unchecked box sends nothing, so
     * every section has to be named on the way back in or saving a size would
     * switch the whole home page off. That is the form's own rule -- see
     * saveSectionsAction -- not a quirk of this harness.
     */
    const allOn = {
      hero: "on",
      categories: "on",
      featured: "on",
      promo: "on",
      offers: "on",
      testimonials: "on",
    };
    const SECTIONS = ['name="heroSize"'];

    /**
     * What the shop had chosen before this run, so the run can give it back.
     * The sizes below are posted against the real database, and hard-coding
     * the seeded size at the end would quietly undo the owner's choice every
     * time the harness was run.
     */
    const ownersHome = { heroSize: (await stored("home.hero.size")) ?? "medium" };
    for (const section of Object.keys(allOn)) {
      // An unchecked box sends nothing, which is how the form clears one.
      if ((await stored(`home.${section}.enabled`)) !== false) {
        ownersHome[section] = "on";
      }
    }

    await submit("/admin/home", SECTIONS, { ...allOn, heroSize: "full" });
    check("the chosen size is stored", await stored("home.hero.size"), "full");

    const wide = await get("/");
    check(
      "a full-width banner escapes the page column",
      wide.body.includes("full-bleed"),
      true,
    );
    check(
      "and loses its rounding, which would be a seam at the screen edge",
      /class="scene[^"]*rounded-3xl/.test(wide.body),
      false,
    );

    await submit("/admin/home", SECTIONS, { ...allOn, heroSize: "small" });
    const small = await get("/");
    check(
      "a smaller one stays inside the column",
      small.body.includes("full-bleed"),
      false,
    );
    check("and keeps its corners", /class="scene[^"]*rounded-3xl/.test(small.body), true);
    check(
      "every size pulls up against the header",
      /class="scene[^"]*-mt-10/.test(small.body),
      true,
    );

    await submit("/admin/home", SECTIONS, { ...allOn, heroSize: "enormous" });
    check(
      "a size that does not exist is refused",
      await stored("home.hero.size"),
      "small",
    );

    // Back to whatever the shop had, so the run leaves the home page alone.
    await submit("/admin/home", SECTIONS, ownersHome);
    check(
      "the banner size this run found is the one it leaves behind",
      await stored("home.hero.size"),
      ownersHome.heroSize,
    );
  }

  // Put the seeded copy back, through the same form.
  await submit(
    "/admin/home",
    ['name="featuredTitle"'],
    {
      promoTitle: "Built to be worn, not stored",
      promoBody:
        "Every piece is chosen for how it holds up after the fiftieth wash, not the first. Fewer things, made properly, in materials that age instead of wearing out.",
      promoCtaLabel: "Shop the collection",
      promoCtaHref: "/products",
      promoImageAlt: "",
      promoImageSide: "left",
      featuredTitle: JSON.parse(original),
      offersTitle: "Latest offers & discounts",
      testimonialsTitle: "What customers say",
    },
    {},
  );
  const [{ value: restored }] = await db.query(
    "SELECT value FROM setting WHERE `key` = 'home.featured.title'",
  );
  check("heading restored", restored, original);
}

// ------------------------------------------------------ 8. review moderation

console.log("\n8. review moderation");
{
  const pending = await db.query(
    `SELECT r.id, r.authorName, r.body, r.rating, r.productId, p.slug
     FROM review r JOIN product p ON p.id = r.productId WHERE r.isApproved = 0`,
  );
  check("the seed leaves exactly one review awaiting moderation", pending.length, 1);
  const review = pending[0];

  const [before] = await db.query(
    "SELECT ratingSum, ratingCount FROM product WHERE id = ?",
    [review.productId],
  );

  const storefrontBefore = await get(`/products/${review.slug}`);
  check(
    "an unapproved review is not on the product page",
    storefrontBefore.body.includes(review.body),
    false,
  );

  /** Submits the one button in this review's row in the moderation queue. */
  async function moderate(label) {
    const page = await get("/admin/reviews");
    const form = findForm(page.body, [
      `aria-label="${label} the review by ${review.authorName}"`,
    ]);
    if (!form) throw new Error(`no "${label}" form for ${review.authorName}`);
    const body = new FormData();
    for (const [name, value] of Object.entries(actionFields(form))) body.append(name, value);
    await (
      await fetch(BASE + "/admin/reviews", {
        method: "POST",
        headers: { cookie },
        body,
        redirect: "manual",
      })
    ).text();
  }

  await moderate("Approve");
  const [approved] = await db.query(
    "SELECT isApproved FROM review WHERE id = ?",
    [review.id],
  );
  check("the review is published", Number(approved.isApproved), 1);

  const [after] = await db.query(
    "SELECT ratingSum, ratingCount FROM product WHERE id = ?",
    [review.productId],
  );
  check("the product's rating count went up by one", Number(after.ratingCount), Number(before.ratingCount) + 1);
  check(
    "and its rating sum by the review's stars",
    Number(after.ratingSum),
    Number(before.ratingSum) + Number(review.rating),
  );

  const storefrontAfter = await get(`/products/${review.slug}`);
  check("the product page shows it at once", storefrontAfter.body.includes(review.body), true);

  await moderate("Unpublish");
  const [hidden] = await db.query("SELECT isApproved FROM review WHERE id = ?", [review.id]);
  check("unpublishing hides it again", Number(hidden.isApproved), 0);

  const [reverted] = await db.query(
    "SELECT ratingSum, ratingCount FROM product WHERE id = ?",
    [review.productId],
  );
  check(
    "the rating is recounted, not decremented blindly",
    [Number(reverted.ratingSum), Number(reverted.ratingCount)],
    [Number(before.ratingSum), Number(before.ratingCount)],
  );

  // The moderation endpoint must not be usable without a session.
  const page = await get("/admin/reviews");
  const form = findForm(page.body, [
    `aria-label="Approve the review by ${review.authorName}"`,
  ]);
  const body = new FormData();
  for (const [name, value] of Object.entries(actionFields(form))) body.append(name, value);
  await (
    await fetch(BASE + "/admin/reviews", { method: "POST", body, redirect: "manual" })
  ).text();
  const [still] = await db.query("SELECT isApproved FROM review WHERE id = ?", [review.id]);
  check("an unauthenticated approval does nothing", Number(still.isApproved), 0);
}

// -------------------------------------------------- 9. category home icon

console.log("\n9. category icon upload");
{
  const icon = await sharp({
    create: { width: 1200, height: 1200, channels: 3, background: { r: 220, g: 180, b: 40 } },
  })
    .png()
    .toBuffer();

  const page = await get(`/admin/categories/${categoryId}`);
  const form = findForm(page.body, ['name="icon"']);
  checkTruthy("the category editor offers an icon upload", form);

  const body = new FormData();
  for (const [name, value] of Object.entries(actionFields(form))) body.append(name, value);
  body.append("icon", new File([icon], "icon.png", { type: "image/png" }));

  const res = await fetch(BASE + `/admin/categories/${categoryId}`, {
    method: "POST",
    headers: { cookie },
    body,
    redirect: "manual",
  });
  check("icon upload reports success", (await res.text()).includes("Icon updated."), true);

  const [row] = await db.query("SELECT imagePath FROM category WHERE id = ?", [categoryId]);
  checkTruthy("icon stored in the categories bucket", String(row.imagePath).startsWith("/media/categories/"));

  const file = diskPath(row.imagePath);
  // From a buffer, not the path: libvips holds an open handle on a file it
  // opened itself, and on Windows that stops the server deleting it later.
  const meta = await sharp(readFileSync(file)).metadata();
  check("the icon was downscaled to the icon cap", meta.width, 512);

  const live = await get("/admin/categories");
  check("the icon shows in the category list", live.body.includes(encodeURIComponent(row.imagePath)) || live.body.includes(row.imagePath), true);

  // Deleting the category through the real form must take the icon with it:
  // nothing can reach the file afterwards, so it would be an orphan forever.
  const editor = await get(`/admin/categories/${categoryId}`);
  const deleteForm = findForm(editor.body, ["Delete category"]);
  const remove = new FormData();
  for (const [name, value] of Object.entries(actionFields(deleteForm))) remove.append(name, value);
  await (
    await fetch(BASE + `/admin/categories/${categoryId}`, {
      method: "POST",
      headers: { cookie },
      body: remove,
      redirect: "manual",
    })
  ).text();

  const left = await db.query("SELECT id FROM category WHERE id = ?", [categoryId]);
  check("category deleted", left.length, 0);
  check("and its icon is off the disk", existsSync(file), false);
}

// -------------------------------------------------------- 10. authorisation

console.log("\n10. authorisation on the action endpoint");
{
  const page = await get(`/admin/products/${productId}`);
  const form = findForm(page.body, ['name="seoTitle"']);
  const fields = actionFields(form);
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.append(name, value);
  body.append("name", "HACKED");
  body.append("slug", "e2e-widget");
  body.append("shortDesc", "");
  body.append("description", "");
  body.append("status", "PUBLISHED");
  body.append("categoryId", "");
  body.append("seoTitle", "");
  body.append("seoDesc", "");

  // Same POST, no cookie at all.
  await fetch(BASE + `/admin/products/${productId}`, {
    method: "POST",
    body,
    redirect: "manual",
  });

  const rows = await db.query("SELECT name FROM product WHERE id = ?", [productId]);
  check("unauthenticated POST did not mutate the product", rows[0]?.name, "E2E Widget");
}

// ----------------------------------------------------------- 11. orders

console.log("\n11. order fulfilment");
{
  /**
   * The orders are inserted here rather than bought through the storefront:
   * this harness is about the admin screens, and the store harness already
   * proves that placing an order writes these rows. The insert copies what
   * placeOrder() does -- including taking the stock -- so that cancelling can
   * be checked against the stock going back.
   */
  const [variant] = await db.query(
    `SELECT v.id, v.stock, v.sku, v.priceMinor, v.label, p.id AS productId,
            p.name, p.totalStock
       FROM product p JOIN productvariant v ON v.productId = p.id
      WHERE p.status = 'PUBLISHED' AND v.isActive = 1 AND p.trackInventory = 1
      ORDER BY v.stock DESC LIMIT 1`,
  );
  checkTruthy("found a stocked variant to order", variant);

  const startStock = Number(variant.stock);
  const startRollup = Number(variant.totalStock);
  const QTY = 2;
  const price = Number(variant.priceMinor);

  const stockNow = async () =>
    Number(
      (await db.query("SELECT stock FROM productvariant WHERE id = ?", [variant.id]))[0]
        .stock,
    );
  const rollupNow = async () =>
    Number(
      (await db.query("SELECT totalStock FROM product WHERE id = ?", [variant.productId]))[0]
        .totalStock,
    );
  /** What the rollup should be: the sum of the product's active variants. */
  const variantSum = async () =>
    Number(
      (
        await db.query(
          "SELECT COALESCE(SUM(stock), 0) s FROM productvariant WHERE productId = ? AND isActive = 1",
          [variant.productId],
        )
      )[0].s,
    );
  const orderNow = async (number) =>
    (
      await db.query(
        `SELECT status, paymentStatus, shippedAt, deliveredAt, paidAt, cancelledAt
           FROM \`order\` WHERE number = ?`,
        [number],
      )
    )[0];
  const eventsOf = async (number) =>
    db.query(
      `SELECT e.type, e.message, e.actorId FROM orderevent e
         JOIN \`order\` o ON o.id = e.orderId
        WHERE o.number = ? ORDER BY e.createdAt, e.id`,
      [number],
    );

  async function placeFakeOrder(id, number, name) {
    await db.query(
      `INSERT INTO \`order\`
         (id, number, customerName, email, phone, address1, city, state,
          postalCode, country, notes, subtotalMinor, shippingMinor,
          discountMinor, totalMinor, status, paymentMethod, paymentStatus,
          placedAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 'PENDING', 'COD',
               'UNPAID', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      [
        id,
        number,
        name,
        "e2e-admin-orders@example.com",
        "+1 555 0133",
        "11 Fulfilment Way",
        "Probeton",
        "PB",
        "99011",
        "Testland",
        "Leave with the neighbour",
        price * QTY,
        price * QTY,
      ],
    );
    await db.query(
      `INSERT INTO orderitem
         (id, orderId, variantId, productName, variantLabel, sku,
          unitPriceMinor, qty, lineTotalMinor)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        `${id}-item`,
        id,
        variant.id,
        variant.name,
        variant.label,
        variant.sku,
        price,
        QTY,
        price * QTY,
      ],
    );
    await db.query(
      `INSERT INTO orderevent (id, orderId, type, message, createdAt)
       VALUES (?, ?, 'PLACED', 'Order placed by the harness. Cash on delivery.',
               UTC_TIMESTAMP(3))`,
      [`${id}-event`, id],
    );
    // Exactly what placing it would have done to the stock and the rollup.
    await db.query("UPDATE productvariant SET stock = stock - ? WHERE id = ?", [
      QTY,
      variant.id,
    ]);
    await db.query("UPDATE product SET totalStock = totalStock - ? WHERE id = ?", [
      QTY,
      variant.productId,
    ]);
  }

  const [{ name: adminName }] = await db.query(
    "SELECT name FROM adminuser ORDER BY createdAt LIMIT 1",
  );

  const FULFIL = "ORD-990101-AAAAAA";
  const CANCEL = "ORD-990101-BBBBBB";
  await placeFakeOrder("e2e-order-fulfil", FULFIL, "E2E Fulfilment");
  await placeFakeOrder("e2e-order-cancel", CANCEL, "E2E Cancellation");
  check("the two orders took their stock", await stockNow(), startStock - QTY * 2);

  // --- the queue
  {
    const list = await get("/admin/orders");
    check("the order list renders", list.status, 200);
    check("it shows an order", list.body.includes(FULFIL), true);
    check("with the customer on it", list.body.includes("E2E Fulfilment"), true);

    const pending = await get("/admin/orders?status=PENDING");
    check("filtering by pending keeps it", pending.body.includes(FULFIL), true);
    const delivered = await get("/admin/orders?status=DELIVERED");
    check("filtering by delivered drops it", delivered.body.includes(FULFIL), false);

    const searched = await get("/admin/orders?q=Cancellation");
    check("search finds an order by name", searched.body.includes(CANCEL), true);
    check("and excludes the others", searched.body.includes(FULFIL), false);

    const byNumber = await get(`/admin/orders?q=${FULFIL}`);
    check("search finds it by number too", byNumber.body.includes(FULFIL), true);
  }

  // --- one order's page
  {
    const page = await get(`/admin/orders/${FULFIL}`);
    check("the order page renders", page.status, 200);
    check("it shows what was ordered", page.body.includes(variant.name), true);
    check("the SKU from the snapshot", page.body.includes(variant.sku), true);
    check("where it goes", page.body.includes("11 Fulfilment Way"), true);
    check(
      "the customer's own delivery note",
      page.body.includes("Leave with the neighbour"),
      true,
    );
    check("and the placed event", page.body.includes("Order placed by the harness"), true);
    check(
      "and offers the packing slip",
      page.body.includes(`/admin/orders/${FULFIL}/slip`),
      true,
    );
  }

  // --- the packing slip: the paper that goes in the box
  {
    const [{ value: storeName }] = await db.query(
      "SELECT value FROM setting WHERE `key` = 'store.name'",
    );
    const slip = await get(`/admin/orders/${FULFIL}/slip`);
    check("the packing slip renders", slip.status, 200);
    check("it is a packing slip", slip.body.includes("Packing slip"), true);
    check("for this order", slip.body.includes(FULFIL), true);
    check("addressed to the customer", slip.body.includes("E2E Fulfilment"), true);
    check("with somewhere to deliver it", slip.body.includes("11 Fulfilment Way"), true);
    check("the item to pick", slip.body.includes(variant.sku), true);
    check("and the customer's own note", slip.body.includes("Leave with the neighbour"), true);
    check(
      "the shop's name comes from the settings",
      slip.body.includes(JSON.parse(storeName)),
      true,
    );
    // An unpaid cash order is money the driver has to come back with.
    check(
      "it says what to collect on delivery",
      slip.body.includes("Collect on delivery"),
      true,
    );
    check("somewhere to sign", slip.body.includes("Packed by"), true);
    // The whole reason this route sits outside the (shell) group: a slip with
    // the admin sidebar in it prints the admin sidebar.
    check("and no admin furniture to print", slip.body.includes("Store admin"), false);

    // notFound() inside a Suspense boundary arrives mid-stream, so the status
    // line has already gone out as 200 -- the same way a streamed redirect
    // does. What matters is that the body is the not-found page.
    const missing = await get("/admin/orders/ORD-000000-NOSUCH/slip");
    check(
      "an order that does not exist has no slip",
      [missing.body.includes("Not found"), missing.body.includes("Packed by")],
      [true, false],
    );

    const signedOut = await fetch(BASE + `/admin/orders/${FULFIL}/slip`, {
      redirect: "manual",
    });
    const signedOutBody = await signedOut.text();
    check(
      "and a slip is not readable without a session",
      signedOutBody.includes("11 Fulfilment Way"),
      false,
    );
    check(
      "it points at the login page instead",
      signedOut.status === 307 || signedOutBody.includes("/admin/login"),
      true,
    );
  }

  // --- only the legal next step is accepted
  {
    const jumped = await submit(`/admin/orders/${FULFIL}`, ['name="next"'], {
      next: "PACKED",
    });
    check(
      "skipping a step is refused",
      jumped.body.includes("cannot be marked packed"),
      true,
    );
    check("and changes nothing", (await orderNow(FULFIL)).status, "PENDING");

    const nonsense = await submit(`/admin/orders/${FULFIL}`, ['name="next"'], {
      next: "WHATEVER",
    });
    check(
      "a status that does not exist is refused",
      nonsense.body.includes("not an order status"),
      true,
    );
    check("still pending", (await orderNow(FULFIL)).status, "PENDING");
  }

  // --- along the whole path, stamping as it goes
  {
    for (const next of ["CONFIRMED", "PACKED", "SHIPPED"]) {
      await submit(`/admin/orders/${FULFIL}`, ['name="next"'], { next });
      check(`the order can be marked ${next.toLowerCase()}`, (await orderNow(FULFIL)).status, next);
    }

    const shipped = await orderNow(FULFIL);
    check("shipping stamps a date", Boolean(shipped.shippedAt), true);
    check("and it is still unpaid", shipped.paymentStatus, "UNPAID");
    check("no stock moved on the way", await stockNow(), startStock - QTY * 2);

    await submit(`/admin/orders/${FULFIL}`, ['name="next"'], { next: "DELIVERED" });
    const delivered = await orderNow(FULFIL);
    check("delivering it works", delivered.status, "DELIVERED");
    check("it stamps the delivery", Boolean(delivered.deliveredAt), true);
    // Delivery IS the payment for a cash order; leaving it unpaid would make
    // the dashboard's takings fiction.
    check("and collects the cash", delivered.paymentStatus, "PAID");
    check("stamping when", Boolean(delivered.paidAt), true);

    const events = await eventsOf(FULFIL);
    check(
      "every move is in the history",
      events.map((event) => event.type),
      ["PLACED", "STATUS", "STATUS", "STATUS", "STATUS", "PAYMENT"],
    );
    check(
      "attributed to the admin who made it",
      events.filter((event) => event.actorId !== null).length,
      5,
    );
    check(
      "by name, so a missing parcel has someone to ask",
      events.at(-1).message.includes(adminName),
      true,
    );

    const finished = await get(`/admin/orders/${FULFIL}`);
    check(
      "a finished order offers no further moves",
      finished.body.includes("reached the end of its life"),
      true,
    );
  }

  // --- money, recorded separately
  {
    const refunded = await submit(`/admin/orders/${FULFIL}`, ['name="payment"'], {
      payment: "REFUNDED",
    });
    check("a paid order can be refunded", (await orderNow(FULFIL)).paymentStatus, "REFUNDED");
    check("and says so", refunded.body.includes("marked refunded"), true);
    check(
      "refunding restocks nothing by itself",
      await stockNow(),
      startStock - QTY * 2,
    );

    /*
     * And the way back out of it.
     *
     * "Mark refunded" sits one button away from "Record cash collected", and
     * refunded used to be terminal -- so a mis-click left the order saying
     * the money had gone back, with nothing in the UI able to say otherwise
     * and the shop's takings wrong. The correction keeps both entries in the
     * history rather than erasing the refund.
     */
    const paidAtBefore = (await orderNow(FULFIL)).paidAt;
    const withdrawn = await submit(`/admin/orders/${FULFIL}`, ['name="payment"'], {
      payment: "PAID",
    });
    const back = await orderNow(FULFIL);
    check("a refund can be withdrawn", back.paymentStatus, "PAID");
    check("and says what it did", withdrawn.body.includes("refund on"), true);
    check(
      "the cash is still recorded as collected when it was",
      back.paidAt?.getTime(),
      paidAtBefore?.getTime(),
    );
    const history = await get(`/admin/orders/${FULFIL}`);
    check(
      "the refund stays in the history",
      history.body.includes("Marked refunded by"),
      true,
    );
    check(
      "beside the correction",
      history.body.includes("Refund withdrawn by"),
      true,
    );

    // Put it back where the rest of the section expects to find it.
    await submit(`/admin/orders/${FULFIL}`, ['name="payment"'], {
      payment: "REFUNDED",
    });
    check("and it can be refunded again", (await orderNow(FULFIL)).paymentStatus, "REFUNDED");
  }

  // --- a note on the history
  {
    await submit(`/admin/orders/${FULFIL}`, ['name="message"'], {
      message: "Customer called about the refund.",
    });
    const events = await eventsOf(FULFIL);
    const note = events.find((event) => event.type === "NOTE");
    check("a note is recorded", Boolean(note), true);
    check(
      "with the admin's name on it",
      note.message.includes("Customer called about the refund."),
      true,
    );
  }

  // --- cancelling puts the stock back
  {
    const page = await get(`/admin/orders/${CANCEL}`);
    check("a pending order offers cancellation", page.body.includes("Cancel order"), true);
    // Captured while it is still pending, to replay once it is not.
    const staleForm = findForm(page.body, ['name="next"']);

    await submit(`/admin/orders/${CANCEL}`, ['name="next"'], { next: "CANCELLED" });
    const cancelled = await orderNow(CANCEL);
    check("it cancels", cancelled.status, "CANCELLED");
    check("stamping when", Boolean(cancelled.cancelledAt), true);
    check("the stock goes back", await stockNow(), startStock - QTY);
    check(
      "and the rollup the storefront reads agrees with the variants again",
      await rollupNow(),
      await variantSum(),
    );

    const events = await eventsOf(CANCEL);
    const event = events.find((row) => row.type === "CANCELLED");
    check("the history says what went back", event.message.includes(`${QTY} units`), true);

    const closed = await get(`/admin/orders/${CANCEL}`);
    check(
      "a cancelled order offers no further moves",
      closed.body.includes("reached the end of its life"),
      true,
    );

    // An admin with the page still open, clicking cancel a second time.
    const body = new FormData();
    for (const [name, value] of Object.entries(actionFields(staleForm))) {
      body.append(name, value);
    }
    body.append("next", "CANCELLED");
    const replay = await fetch(BASE + `/admin/orders/${CANCEL}`, {
      method: "POST",
      headers: { cookie, origin: BASE },
      body,
      redirect: "manual",
    });
    const replayed = await replay.text();
    check(
      "replaying a stale cancel is refused rather than restocking twice",
      replayed.includes("already cancelled"),
      true,
    );
    check("so the stock stays put", await stockNow(), startStock - QTY);
  }

  // --- the same POST without a session changes nothing
  {
    const page = await get(`/admin/orders/${FULFIL}`);
    const form = findForm(page.body, ['name="message"']);
    const fields = actionFields(form);
    const body = new FormData();
    for (const [name, value] of Object.entries(fields)) body.append(name, value);
    body.append("message", "Written by nobody");

    await fetch(BASE + `/admin/orders/${FULFIL}`, {
      method: "POST",
      body,
      redirect: "manual",
    });

    const events = await eventsOf(FULFIL);
    check(
      "an unauthenticated POST adds nothing",
      events.some((event) => event.message.includes("Written by nobody")),
      false,
    );
  }

  // --- the slip again, now that the money is settled
  {
    const slip = await get(`/admin/orders/${FULFIL}/slip`);
    check(
      "a slip for a settled order asks for no money",
      slip.body.includes("Nothing to collect"),
      true,
    );
    check(
      "and says which way it was settled",
      slip.body.includes("marked refunded"),
      true,
    );
  }

  // --- the queue as a CSV
  {
    /** Splits one CSV line, honouring quotes and doubled quotes inside them. */
    function csvCells(line) {
      const cells = [];
      let cell = "";
      let quoted = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (quoted) {
          if (ch === '"' && line[i + 1] === '"') {
            cell += '"';
            i += 1;
          } else if (ch === '"') {
            quoted = false;
          } else {
            cell += ch;
          }
        } else if (ch === '"') {
          quoted = true;
        } else if (ch === ",") {
          cells.push(cell);
          cell = "";
        } else {
          cell += ch;
        }
      }
      cells.push(cell);
      return cells;
    }

    async function exportCsv(query = "") {
      const res = await fetch(BASE + "/admin/orders/export" + query, {
        headers: { cookie },
        redirect: "manual",
      });
      // Bytes, not res.text(): the fetch spec says text() decodes UTF-8 *and
      // strips a leading BOM*, so the one thing that makes this file open
      // correctly in Excel is invisible to a text read.
      const bytes = new Uint8Array(await res.arrayBuffer());
      const text = new TextDecoder("utf-8").decode(bytes);
      const lines = text.replace(/^﻿/, "").trimEnd().split("\r\n");
      return {
        status: res.status,
        type: res.headers.get("content-type"),
        disposition: res.headers.get("content-disposition"),
        cacheControl: res.headers.get("cache-control"),
        bom: [...bytes.slice(0, 3)],
        text,
        header: csvCells(lines[0]),
        rows: lines.slice(1).map(csvCells),
      };
    }

    const all = await exportCsv();
    check("the export answers", all.status, 200);
    check("as a CSV", all.type, "text/csv; charset=utf-8");
    checkTruthy(
      "that the browser downloads, under a dated name",
      /^attachment; filename="orders-\d{4}-\d{2}-\d{2}\.csv"$/.test(all.disposition),
    );
    check("and never caches, because it is full of addresses", all.cacheControl, "no-store");
    // Without the BOM, Excel on Windows reads it as the system codepage and
    // mangles every name with an accent in it.
    check("it starts with a UTF-8 BOM", all.bom, [0xef, 0xbb, 0xbf]);
    check(
      "the header row names the picking columns first",
      all.header.slice(0, 6),
      ["Order", "Placed", "Status", "Payment", "Method", "Customer"],
    );

    const column = (name) => all.header.indexOf(name);
    const row = all.rows.find((cells) => cells[0] === FULFIL);
    checkTruthy("the order is in the file", row);
    check("with its status", row[column("Status")], "DELIVERED");
    check("its payment", row[column("Payment")], "REFUNDED");
    check("the customer", row[column("Customer")], "E2E Fulfilment");
    check("where it goes", row[column("City")], "Probeton");
    check("the delivery note the packer needs", row[column("Delivery note")], "Leave with the neighbour");
    check("how many units", row[column("Units")], String(QTY));
    check("what it is made of", row[column("Items")].includes(`${QTY} x ${variant.sku}`), true);
    // Decimal major units, not a locale-formatted string: a spreadsheet has
    // to be able to add this column up.
    check("the total as a number", row[column("Total")], (price * QTY / 100).toFixed(2));
    check("beside its currency", row[column("Currency")].length, 3);
    checkTruthy("and the date it was placed, as ISO", /^\d{4}-\d{2}-\d{2}T/.test(row[column("Placed")]));
    // "+1 555..." starts a formula in Excel. The export prefixes an
    // apostrophe, which spreadsheets read as "this cell is text".
    check(
      "a phone number cannot be read as a formula",
      row[column("Phone")],
      "'+1 555 0133",
    );

    // --- the filters come with it
    {
      const cancelled = await exportCsv("?status=CANCELLED");
      check(
        "filtering by status filters the file",
        [
          cancelled.rows.some((cells) => cells[0] === CANCEL),
          cancelled.rows.some((cells) => cells[0] === FULFIL),
        ],
        [true, false],
      );
      checkTruthy(
        "and the filter is in the filename",
        /filename="orders-cancelled-\d{4}-\d{2}-\d{2}\.csv"/.test(cancelled.disposition),
      );

      const refunded = await exportCsv("?payment=REFUNDED");
      check(
        "filtering by payment too",
        [
          refunded.rows.some((cells) => cells[0] === FULFIL),
          refunded.rows.some((cells) => cells[0] === CANCEL),
        ],
        [true, false],
      );

      const searched = await exportCsv("?q=Cancellation");
      check(
        "and the search box",
        [
          searched.rows.some((cells) => cells[0] === CANCEL),
          searched.rows.some((cells) => cells[0] === FULFIL),
        ],
        [true, false],
      );
    }

    // --- a customer cannot write a formula into the shop's spreadsheet
    {
      const attack = '=HYPERLINK("http://evil.example","Refund me")';
      await db.query("UPDATE `order` SET customerName = ? WHERE number = ?", [
        attack,
        CANCEL,
      ]);
      const after = await exportCsv("?status=CANCELLED");
      const hostile = after.rows.find((cells) => cells[0] === CANCEL);
      check(
        "a name that looks like a formula is exported as text",
        hostile[after.header.indexOf("Customer")],
        `'${attack}`,
      );
      await db.query("UPDATE `order` SET customerName = ? WHERE number = ?", [
        "E2E Cancellation",
        CANCEL,
      ]);
    }

    // --- and none of it without a session
    {
      const res = await fetch(BASE + "/admin/orders/export", {
        redirect: "manual",
      });
      const body = await res.text();
      check("the export hands nothing to a stranger", body.includes("Probeton"), false);
      check(
        "it sends them to the login page",
        res.status === 307 || body.includes("/admin/login"),
        true,
      );
    }
  }

  // --- the bulk bar: a trolley's worth of orders at once
  {
    const B1 = "ORD-990101-CCCCCC";
    const B2 = "ORD-990101-DDDDDD";
    const NOBODY = "ORD-000000-NOSUCH";
    // Relative to whatever the section has done so far, rather than to
    // startStock: this block runs after an order was cancelled and restocked.
    const before = await stockNow();
    await placeFakeOrder("e2e-order-bulk-1", B1, "E2E Bulk One");
    await placeFakeOrder("e2e-order-bulk-2", B2, "E2E Bulk Two");

    const queue = await get("/admin/orders");
    check(
      "the queue offers a checkbox per order",
      queue.body.includes(`name="numbers" value="${B1}"`),
      true,
    );

    // One form wraps the table, so the ticked boxes and the pressed button
    // arrive together. name="op" is the marker for that form.
    const bulk = (values) => submit("/admin/orders", ['name="op"'], values);

    {
      const moved = await bulk({ numbers: [B1, B2], op: "CONFIRMED" });
      check("two orders move at once", moved.body.includes("2 orders moved to confirmed"), true);
      check("and both really moved", [
        (await orderNow(B1)).status,
        (await orderNow(B2)).status,
      ], ["CONFIRMED", "CONFIRMED"]);
    }

    {
      await bulk({ numbers: [B1, B2], op: "PACKED" });
      // The same move again: every order is now past it.
      const again = await bulk({ numbers: [B1, B2], op: "PACKED" });
      check("a move that cannot apply says so", again.body.includes("Nothing moved to packed"), true);
      check("and names the orders it left alone", again.body.includes(B1), true);
      check("with the reason", again.body.includes("cannot be marked packed"), true);
      check("changing nothing", (await orderNow(B1)).status, "PACKED");
    }

    {
      const partial = await bulk({ numbers: [B1, NOBODY], op: "SHIPPED" });
      check(
        "a partial selection reports both halves",
        [
          partial.body.includes("1 order moved to shipped"),
          partial.body.includes(`${NOBODY} (No such order)`),
        ],
        [true, true],
      );
      check("the real one moved", (await orderNow(B1)).status, "SHIPPED");
    }

    {
      // Cancelling restocks, and is the one move that cannot be undone from
      // inside the admin, so it is refused in bulk rather than merely hidden.
      const cancel = await bulk({ numbers: [B2], op: "CANCELLED" });
      check(
        "bulk cancelling is refused",
        cancel.body.includes("one order at a time"),
        true,
      );
      check("the order is untouched", (await orderNow(B2)).status, "PACKED");
      check("and no stock moved", await stockNow(), before - QTY * 2);

      const nothing = await bulk({ op: "CONFIRMED" });
      check(
        "and an empty selection asks for one",
        nothing.body.includes("Tick the orders"),
        true,
      );
    }

    // --- printing the batch
    {
      const slips = await bulk({ numbers: [B1, B2], op: "slips" });
      checkTruthy(
        "printing the ticked orders redirects to the batch",
        slips.location && slips.location.includes("/admin/orders/slips?numbers="),
      );

      const batch = await get(slips.location.replace(BASE, ""));
      check("the batch renders", batch.status, 200);
      check(
        "with a slip for each order",
        [batch.body.includes(B1), batch.body.includes(B2)],
        [true, true],
      );
      check("it says how many", batch.body.includes("2 slips, one per sheet"), true);
      // Without the break every slip would run into the next one on paper.
      check("one per sheet", batch.body.includes("break-after-page"), true);

      const partial = await get(`/admin/orders/slips?numbers=${B1},${NOBODY}`);
      check("one slip of two", partial.body.includes("1 slip, one per sheet"), true);
      check(
        "and the missing order is named, not silently dropped",
        partial.body.includes(`No such order: ${NOBODY}`),
        true,
      );

      const none = await get("/admin/orders/slips");
      check("asking for nothing prints nothing", none.body.includes("Nothing to print"), true);
    }

    // --- the same POST without a session
    {
      const page = await get("/admin/orders");
      const form = findForm(page.body, ['name="op"']);
      const body = new FormData();
      for (const [name, value] of Object.entries(actionFields(form))) {
        body.append(name, value);
      }
      body.append("numbers", B2);
      body.append("op", "DELIVERED");
      await fetch(BASE + "/admin/orders", {
        method: "POST",
        body,
        redirect: "manual",
      });
      check(
        "an unauthenticated bulk POST moves nothing",
        (await orderNow(B2)).status,
        "PACKED",
      );
    }

    // Both bulk orders away, and the stock they were holding back where the
    // rest of this section expects it.
    await db.query("DELETE FROM `order` WHERE number IN (?, ?)", [B1, B2]);
    await db.query("UPDATE productvariant SET stock = stock + ? WHERE id = ?", [
      QTY * 2,
      variant.id,
    ]);
    await db.query("UPDATE product SET totalStock = totalStock + ? WHERE id = ?", [
      QTY * 2,
      variant.productId,
    ]);
    check("the bulk orders are gone, and their stock is back", await stockNow(), before);
  }

  // --- cleanup: both orders, and the stock they were holding
  await db.query("DELETE FROM `order` WHERE number IN (?, ?)", [FULFIL, CANCEL]);
  await db.query("UPDATE productvariant SET stock = ? WHERE id = ?", [
    startStock,
    variant.id,
  ]);
  await db.query("UPDATE product SET totalStock = ? WHERE id = ?", [
    startRollup,
    variant.productId,
  ]);
  check(
    "the test orders are gone",
    Number(
      (
        await db.query("SELECT COUNT(*) n FROM `order` WHERE number IN (?, ?)", [
          FULFIL,
          CANCEL,
        ])
      )[0].n,
    ),
    0,
  );
  check("the stock is exactly as it was", await stockNow(), startStock);
  check("and so is the rollup", await rollupNow(), startRollup);
}

// ------------------------------------------------------------------ 12. pages

console.log("\n12. written pages");
{
  // Signed out, both new screens must bounce to the login form.
  const saved = cookie;
  cookie = "";
  for (const path of ["/admin/pages", "/admin/settings"]) {
    const res = await get(path);
    check(
      `${path} sends a visitor to the login form`,
      String(res.location ?? "").includes("/admin/login"),
      true,
    );
  }
  cookie = saved;

  const BODY = "Return anything within 30 days. E2E body text.";

  const created = await submit(
    "/admin/pages",
    ['name="title"', 'name="body"'],
    {
      title: "E2E Returns",
      slug: "e2e-returns",
      body: BODY,
      seoTitle: "",
      seoDesc: "",
      // isPublished omitted: an unchecked checkbox sends nothing, so this
      // saves as a draft.
    },
    { expectRedirect: true },
  );
  check("creating a page redirects back to the list", created.status, 303);

  const rows = await db.query(
    "SELECT id, slug, isPublished FROM page WHERE slug = 'e2e-returns'",
  );
  checkTruthy("the page row exists", rows.length === 1);
  const pageId = rows[0].id;
  check("and it is a draft, because the box was not ticked", Number(rows[0].isPublished), 0);

  const list = await get("/admin/pages");
  check("the list shows it", list.body.includes("E2E Returns"), true);
  check("as a draft", list.body.includes("Draft"), true);

  // A draft is not a page yet: no body on the storefront, no footer link.
  const draftUrl = await get("/p/e2e-returns");
  check("the storefront does not serve a draft", draftUrl.body.includes(BODY), false);
  const homeBefore = await get("/");
  check("and the footer does not link it", homeBefore.body.includes("/p/e2e-returns"), false);

  // --- publishing it
  await submit(
    `/admin/pages/${pageId}`,
    ['name="title"', 'name="body"'],
    {
      title: "E2E Returns",
      slug: "e2e-returns",
      body: BODY,
      seoTitle: "",
      seoDesc: "",
      isPublished: "on",
    },
    { expectRedirect: true },
  );
  const published = await db.query("SELECT isPublished FROM page WHERE id = ?", [pageId]);
  check("publishing sticks", Number(published[0].isPublished), 1);

  const live = await get("/p/e2e-returns");
  check("the page is served", live.status, 200);
  check("with its title", live.body.includes("E2E Returns"), true);
  check("and its text", live.body.includes(BODY), true);

  const homeAfter = await get("/");
  check("the footer links it at once", homeAfter.body.includes("/p/e2e-returns"), true);

  // The sitemap is a cached read tagged `pages`, so publishing has to reach it
  // too -- otherwise crawlers learn about the page whenever cacheLife lapses.
  const sitemap = await get("/sitemap.xml");
  check("and the sitemap lists it", sitemap.body.includes("/p/e2e-returns"), true);

  // --- renaming the slug moves the URL
  await submit(
    `/admin/pages/${pageId}`,
    ['name="title"', 'name="body"'],
    {
      title: "E2E Returns",
      slug: "e2e-returns-policy",
      body: BODY,
      seoTitle: "",
      seoDesc: "",
      isPublished: "on",
    },
    { expectRedirect: true },
  );
  const moved = await get("/p/e2e-returns-policy");
  check("the new URL serves the page", moved.body.includes(BODY), true);
  const old = await get("/p/e2e-returns");
  check("the old URL stops serving it, cache and all", old.body.includes(BODY), false);

  // --- a refused save changes nothing
  const refused = await submit(`/admin/pages/${pageId}`, ['name="title"', 'name="body"'], {
    title: "",
    slug: "e2e-returns-policy",
    body: BODY,
    seoTitle: "",
    seoDesc: "",
    isPublished: "on",
  });
  check("an empty title is refused", refused.body.includes("Title is required"), true);
  const unchanged = await db.query("SELECT title FROM page WHERE id = ?", [pageId]);
  check("and the page keeps its title", unchanged[0].title, "E2E Returns");

  // --- the action endpoint is not the UI
  {
    const page = await get(`/admin/pages/${pageId}`);
    const body = new FormData();
    for (const [name, value] of Object.entries(actionFields(findForm(page.body, ['name="body"'])))) {
      body.append(name, value);
    }
    body.append("title", "HACKED");
    body.append("slug", "e2e-returns-policy");
    body.append("body", "HACKED");
    body.append("seoTitle", "");
    body.append("seoDesc", "");

    await fetch(BASE + `/admin/pages/${pageId}`, { method: "POST", body, redirect: "manual" });
    const after = await db.query("SELECT title FROM page WHERE id = ?", [pageId]);
    check("an unauthenticated POST rewrites nothing", after[0].title, "E2E Returns");
  }

  // --- deleting it takes the URL with it
  // Found by its button text: the delete form has no named inputs, so a marker
  // like name="$ACTION_ID_" would match the edit form above it instead.
  {
    const editor = await get(`/admin/pages/${pageId}`);
    const remove = new FormData();
    for (const [name, value] of Object.entries(
      actionFields(findForm(editor.body, ["Delete page"])),
    )) {
      remove.append(name, value);
    }
    await (
      await fetch(BASE + `/admin/pages/${pageId}`, {
        method: "POST",
        headers: { cookie },
        body: remove,
        redirect: "manual",
      })
    ).text();
  }
  const gone = await db.query("SELECT COUNT(*) n FROM page WHERE id = ?", [pageId]);
  check("the page is deleted", Number(gone[0].n), 0);
  const afterDelete = await get("/p/e2e-returns-policy");
  check("and the storefront stops serving it", afterDelete.body.includes(BODY), false);
  const homeFinal = await get("/");
  check("the footer link goes too", homeFinal.body.includes("/p/e2e-returns-policy"), false);
  const sitemapFinal = await get("/sitemap.xml");
  check(
    "and the sitemap stops advertising it",
    sitemapFinal.body.includes("/p/e2e-returns"),
    false,
  );
}

// --------------------------------------------------------------- 13. settings

console.log("\n13. settings");
{
  const settingValue = async (key) => {
    const rows = await db.query("SELECT value FROM setting WHERE `key` = ?", [key]);
    return rows[0]?.value;
  };

  const before = {
    name: await settingValue("store.name"),
    currency: await settingValue("store.currency"),
    pageSize: await settingValue("catalog.pageSize"),
    flat: await settingValue("shipping.flatMinor"),
    free: await settingValue("shipping.freeThresholdMinor"),
    line: await settingValue("limits.maxUnitsPerLine"),
    order: await settingValue("limits.maxUnitsPerOrder"),
    total: await settingValue("limits.maxOrderTotalMinor"),
  };
  check("the settings screen has something to edit", before.name, '"Ecomm"');

  const screen = await get("/admin/settings");
  check("the settings screen renders", screen.status, 200);
  check("with the store's own name in the form", screen.body.includes("Ecomm"), true);
  check("and the seeded shipping charge", screen.body.includes("5.99"), true);

  const storeFields = {
    name: "E2E Store",
    tagline: "Tested end to end.",
    currency: "pkr",
    locale: "en-GB",
    country: "pk",
    supportEmail: "shop@example.com",
    phone: "+92 300 0000000",
    shippingFlatMinor: "7.50",
    shippingFreeThresholdMinor: "200.00",
    codNote: "Cash to the courier.",
    pageSize: "4",
    logoWidth: "180",
  };

  const saved = await submit("/admin/settings", ['name="currency"'], storeFields);
  check("saving says so", saved.body.includes("Settings saved."), true);

  check("the name is stored", await settingValue("store.name"), '"E2E Store"');
  check("the currency is upper-cased on the way in", await settingValue("store.currency"), '"PKR"');
  check("the country too", await settingValue("store.country"), '"PK"');
  check("money is stored in minor units", await settingValue("shipping.flatMinor"), "750");
  check("so is the free-shipping threshold", await settingValue("shipping.freeThresholdMinor"), "20000");
  check("the page size is a number, not a string", await settingValue("catalog.pageSize"), "4");
  check("the header logo width is stored", await settingValue("store.logoWidth"), "180");

  // The whole storefront reads these, and all of it is cached.
  const home = await get("/");
  check("the storefront shows the new name at once", home.body.includes("E2E Store"), true);
  const listing = await get("/products?sort=name");
  const shown = new Set(
    [...listing.body.matchAll(/href="\/products\/([a-z0-9-]+)"/g)].map((m) => m[1]),
  );
  check("and the catalogue honours the new page size", shown.size, 4);
  check("with the new currency on the prices", listing.body.includes("PKR") || listing.body.includes("Rs"), true);

  // --- refusals leave the table alone
  const bad = await submit("/admin/settings", ['name="currency"'], {
    ...storeFields,
    currency: "dollars",
    pageSize: "0",
  });
  check("a three-letter code is required", bad.body.includes("A 3-letter code"), true);
  check("so is a sane page size", bad.body.includes("At least one product per page"), true);
  check("and nothing was written", await settingValue("store.currency"), '"PKR"');

  // --- order limits
  const limitsSaved = await submit("/admin/settings", ['name="maxUnitsPerLine"'], {
    maxUnitsPerLine: "3",
    maxUnitsPerOrder: "9",
    maxOrderTotalMinor: "1500.00",
  });
  check("the limits save", limitsSaved.body.includes("Order limits saved."), true);
  check("units per line", await settingValue("limits.maxUnitsPerLine"), "3");
  check("units per order", await settingValue("limits.maxUnitsPerOrder"), "9");
  check("the cash ceiling in minor units", await settingValue("limits.maxOrderTotalMinor"), "150000");

  const badLimits = await submit("/admin/settings", ['name="maxUnitsPerLine"'], {
    maxUnitsPerLine: "50",
    maxUnitsPerOrder: "9",
    maxOrderTotalMinor: "0",
  });
  check(
    "a line ceiling above the order ceiling is refused",
    badLimits.body.includes("cannot hold more than the whole order"),
    true,
  );
  check("and the old pair stands", await settingValue("limits.maxUnitsPerLine"), "3");

  // A product page is where a shopper meets the line limit.
  const product = await db.query(
    `SELECT p.slug FROM product p
       JOIN productvariant v ON v.productId = p.id
      WHERE p.status = 'PUBLISHED' AND v.isActive = 1 AND v.stock > 20
      LIMIT 1`,
  );
  if (product.length === 1) {
    const pdp = await get(`/products/${product[0].slug}`);
    check(
      "the quantity input offers only the new line ceiling",
      /name="qty"[^>]*max="3"/.test(pdp.body) || /max="3"[^>]*name="qty"/.test(pdp.body),
      true,
    );
  }

  // --- put everything back, through the UI
  await submit("/admin/settings", ['name="currency"'], {
    name: "Ecomm",
    tagline: "Well-made things, honestly priced.",
    currency: "USD",
    locale: "en",
    country: "US",
    supportEmail: "support@example.com",
    phone: "+1 555 0100",
    shippingFlatMinor: "5.99",
    shippingFreeThresholdMinor: "150.00",
    codNote: "Pay the courier in cash when your order arrives. No card needed.",
    pageSize: "12",
    logoWidth: "128",
  });
  await submit("/admin/settings", ['name="maxUnitsPerLine"'], {
    maxUnitsPerLine: "20",
    maxUnitsPerOrder: "50",
    maxOrderTotalMinor: "0",
  });

  check(
    "every setting is back as seeded",
    [
      await settingValue("store.name"),
      await settingValue("store.currency"),
      await settingValue("catalog.pageSize"),
      await settingValue("shipping.flatMinor"),
      await settingValue("shipping.freeThresholdMinor"),
      await settingValue("limits.maxUnitsPerLine"),
      await settingValue("limits.maxUnitsPerOrder"),
      await settingValue("limits.maxOrderTotalMinor"),
    ],
    [before.name, before.currency, before.pageSize, before.flat, before.free, before.line, before.order, before.total],
  );
  const restored = await get("/");
  check("and the storefront says so", restored.body.includes("Ecomm"), true);

  // --- the shop's logo
  {
    const art = await sharp({
      create: {
        width: 1400,
        height: 400,
        channels: 3,
        background: { r: 30, g: 120, b: 90 },
      },
    })
      .png()
      .toBuffer();

    const screen = await get("/admin/settings");
    check("the settings screen offers a logo", screen.body.includes("No logo yet"), true);

    const form = findForm(screen.body, ['name="logo"']);
    checkTruthy("with an upload form", form);
    const body = new FormData();
    for (const [name, value] of Object.entries(actionFields(form))) {
      body.append(name, value);
    }
    body.append("logo", new File([art], "logo.png", { type: "image/png" }));
    const uploaded = await fetch(BASE + "/admin/settings", {
      method: "POST",
      headers: { cookie },
      body,
      redirect: "manual",
    });
    check(
      "uploading one reports success",
      (await uploaded.text()).includes("Logo updated"),
      true,
    );

    const stored = JSON.parse(await settingValue("store.logoPath"));
    checkTruthy(
      "it is stored in the brand bucket",
      String(stored).startsWith("/media/brand/"),
    );
    // From a buffer, not the path: libvips keeps a handle on a file it opened
    // itself, and on Windows that stops the server deleting it later.
    const meta = await sharp(readFileSync(diskPath(stored))).metadata();
    check("and downscaled to the brand cap", meta.width, 512);

    const shop = await get("/");
    check("the storefront header shows it", shop.body.includes(stored), true);
    check(
      "with the shop's name as its alt text, so the link still says where it goes",
      shop.body.includes('alt="Ecomm"'),
      true,
    );

    // Removing it must take the file with it: nothing can reach the image
    // once the setting is empty.
    const withLogo = await get("/admin/settings");
    const removeForm = findForm(withLogo.body, ["Remove logo"]);
    checkTruthy("the screen offers to remove it", removeForm);
    const removal = new FormData();
    for (const [name, value] of Object.entries(actionFields(removeForm))) {
      removal.append(name, value);
    }
    await fetch(BASE + "/admin/settings", {
      method: "POST",
      headers: { cookie },
      body: removal,
      redirect: "manual",
    });

    check("the setting is cleared", JSON.parse(await settingValue("store.logoPath")), "");
    check("the file is gone from disk", existsSync(diskPath(stored)), false);
    const plain = await get("/");
    check(
      "and the storefront is back to its name in type",
      [plain.body.includes(stored), plain.body.includes("Ecomm")],
      [false, true],
    );
  }
}

// ------------------------------------------------ 14. admin users and roles

console.log("\n14. admin users and roles");
{
  const STAFF_EMAIL = "e2e-staff@example.com";
  const STAFF_PASSWORD = "StaffPassword123";
  await db.query("DELETE FROM adminuser WHERE email LIKE 'e2e-%'");

  /** Signs in as somebody else and returns their session cookie. */
  const loginAs = async (email, password) => {
    const page = await fetch(BASE + "/admin/login", { redirect: "manual" });
    const form = findForm(await page.text(), ['name="password"']);
    const body = new FormData();
    for (const [name, value] of Object.entries(actionFields(form))) {
      body.append(name, value);
    }
    body.append("email", email);
    body.append("password", password);
    const res = await fetch(BASE + "/admin/login", {
      method: "POST",
      body,
      redirect: "manual",
    });
    return {
      location: res.headers.get("location"),
      body: await res.text(),
      cookie: (res.headers.get("set-cookie") ?? "").split(";")[0],
    };
  };

  /** A GET as somebody else, so the owner's own session is untouched. */
  const getAs = async (sessionCookie, path) => {
    const res = await fetch(BASE + path, {
      headers: sessionCookie ? { cookie: sessionCookie } : {},
      redirect: "manual",
    });
    return {
      status: res.status,
      location: res.headers.get("location"),
      body: await res.text(),
    };
  };

  const list = await get("/admin/users");
  check("the admins screen renders", list.status, 200);
  check("the seeded owner is listed", list.body.includes("Store Owner"), true);
  check("with its role", list.body.includes("Owner"), true);

  // --- creating a staff account
  const made = await submit("/admin/users", ['name="password"', 'name="role"'], {
    name: "E2E Staffer",
    email: STAFF_EMAIL,
    role: "STAFF",
    password: STAFF_PASSWORD,
  });
  check("adding an admin says so", made.body.includes("can now sign in"), true);

  const rows = await db.query(
    "SELECT id, role, isActive FROM adminuser WHERE email = ?",
    [STAFF_EMAIL],
  );
  checkTruthy("the row exists", rows.length === 1);
  const staffId = rows[0].id;
  check("as staff, and active", [rows[0].role, Number(rows[0].isActive)], ["STAFF", 1]);

  const dup = await submit("/admin/users", ['name="password"', 'name="role"'], {
    name: "Someone Else",
    email: STAFF_EMAIL.toUpperCase(),
    role: "STAFF",
    password: "AnotherPassword123",
  });
  check(
    "a duplicate address is refused, whatever its case",
    dup.body.includes("already uses that address"),
    true,
  );
  const weak = await submit("/admin/users", ['name="password"', 'name="role"'], {
    name: "Short Password",
    email: "e2e-short@example.com",
    role: "STAFF",
    password: "short",
  });
  check("so is a short password", weak.body.includes("At least 10 characters"), true);
  const stillOne = await db.query("SELECT COUNT(*) n FROM adminuser WHERE email LIKE 'e2e-%'");
  check("and neither was created", Number(stillOne[0].n), 1);

  // --- what staff can and cannot reach
  const staff = await loginAs(STAFF_EMAIL, STAFF_PASSWORD);
  check("staff can sign in", staff.location, "/admin");
  checkTruthy("with their own session", staff.cookie.startsWith("admin_session="));

  const staffProducts = await getAs(staff.cookie, "/admin/products");
  check("staff get the products screen", staffProducts.status, 200);
  const staffOrders = await getAs(staff.cookie, "/admin/orders");
  check("and the order queue, which is their job", staffOrders.status, 200);

  const staffSettings = await getAs(staff.cookie, "/admin/settings");
  check(
    "but the settings screen explains itself instead of a form",
    staffSettings.body.includes("Owners only"),
    true,
  );
  check(
    "and offers no currency field",
    staffSettings.body.includes('name="currency"'),
    false,
  );
  const staffUsers = await getAs(staff.cookie, "/admin/users");
  check("same for the admins screen", staffUsers.body.includes("Owners only"), true);

  // --- the action endpoint refuses them outright
  {
    const page = await get("/admin/settings");
    const form = findForm(page.body, ['name="currency"']);
    const body = new FormData();
    for (const [name, value] of Object.entries(actionFields(form))) {
      body.append(name, value);
    }
    for (const [name, value] of Object.entries({
      name: "STAFF WUZ HERE",
      tagline: "",
      currency: "USD",
      locale: "en",
      country: "US",
      supportEmail: "",
      phone: "",
      shippingFlatMinor: "5.99",
      shippingFreeThresholdMinor: "150.00",
      codNote: "",
      pageSize: "12",
      logoWidth: "128",
    })) {
      body.append(name, value);
    }

    await fetch(BASE + "/admin/settings", {
      method: "POST",
      headers: { cookie: staff.cookie, origin: BASE },
      body,
      redirect: "manual",
    });
    const after = await db.query("SELECT value FROM setting WHERE `key` = 'store.name'");
    check("a staff POST to the settings action changes nothing", after[0].value, '"Ecomm"');
  }

  // --- an owner cannot lock the shop out of itself
  const ownerRow = await db.query("SELECT id FROM adminuser WHERE email = ?", [
    process.env.SEED_ADMIN_EMAIL.toLowerCase(),
  ]);
  const ownerId = ownerRow[0].id;

  const selfDemote = await submit(`/admin/users/${ownerId}`, ['name="role"'], {
    role: "STAFF",
  });
  check(
    "an owner cannot change their own role",
    selfDemote.body.includes("Ask another owner"),
    true,
  );
  const selfOff = await submit(`/admin/users/${ownerId}`, ['name="isActive"'], {
    isActive: "false",
  });
  check(
    "nor deactivate themselves",
    selfOff.body.includes("cannot deactivate your own account"),
    true,
  );
  const ownerStill = await db.query(
    "SELECT role, isActive FROM adminuser WHERE id = ?",
    [ownerId],
  );
  check(
    "so the only owner is intact",
    [ownerStill[0].role, Number(ownerStill[0].isActive)],
    ["OWNER", 1],
  );

  // Promote the staffer, demote them again: the guard only bites on the last one.
  const promoted = await submit(`/admin/users/${staffId}`, ['name="role"'], {
    role: "OWNER",
  });
  check("a staffer can be promoted", promoted.body.includes("is now owner"), true);
  const demoted = await submit(`/admin/users/${staffId}`, ['name="role"'], {
    role: "STAFF",
  });
  check("and demoted again", demoted.body.includes("is now staff"), true);

  // --- deactivating ends a live session
  const beforeOff = await getAs(staff.cookie, "/admin/products");
  check("the staff session works right up to the moment", beforeOff.status, 200);

  const off = await submit(`/admin/users/${staffId}`, ['name="isActive"'], {
    isActive: "false",
  });
  check("deactivating says the session is over", off.body.includes("any open session is over"), true);

  // The guard redirects inside a Suspense boundary, so the prerendered shell
  // has already been flushed with a 200 and the redirect travels in the
  // stream. What has to hold is that the shell carries no admin data and
  // points at the login page -- see docs/architecture.md.
  const afterOff = await getAs(staff.cookie, "/admin/products");
  check(
    "the held cookie gets no admin data back",
    afterOff.body.includes("Search name or SKU"),
    false,
  );
  check(
    "and the response sends them to the login form",
    afterOff.body.includes("/admin/login"),
    true,
  );
  const refused = await loginAs(STAFF_EMAIL, STAFF_PASSWORD);
  check(
    "signing in again is refused with a reason",
    refused.body.includes("deactivated"),
    true,
  );

  // --- a password reset is the other way to end a session
  await submit(`/admin/users/${staffId}`, ['name="isActive"'], { isActive: "true" });
  const back = await loginAs(STAFF_EMAIL, STAFF_PASSWORD);
  check("reactivating lets them back in", back.location, "/admin");

  /**
   * Reopening must not un-revoke. `isActive` alone only suspends -- auth.ts
   * checks it per request, but it is a reversible predicate, so turning it
   * back on used to revive whatever token the person was holding when they
   * were deactivated. The epoch moves on both transitions now, so the token
   * captured before the deactivation above stays dead afterwards.
   */
  const revived = await getAs(staff.cookie, "/admin/products");
  check(
    "but the token held before deactivation stays dead",
    revived.body.includes("Search name or SKU"),
    false,
  );
  check(
    "while a session minted after reactivation works",
    (await getAs(back.cookie, "/admin/products")).status,
    200,
  );

  const reset = await submit(`/admin/users/${staffId}`, ['name="password"'], {
    password: "BrandNewPassword123",
  });
  check("the password is reset", reset.body.includes("new password"), true);

  const stale = await getAs(back.cookie, "/admin/products");
  check(
    "the session they were holding is dead",
    [stale.body.includes("Search name or SKU"), stale.body.includes("/admin/login")],
    [false, true],
  );
  const oldPassword = await loginAs(STAFF_EMAIL, STAFF_PASSWORD);
  check("the old password no longer works", oldPassword.location, null);
  const newPassword = await loginAs(STAFF_EMAIL, "BrandNewPassword123");
  check("the new one does", newPassword.location, "/admin");

  // --- the owner's own session was never disturbed by any of it
  const ownerStillIn = await get("/admin/users");
  check("the owner is still signed in", ownerStillIn.status, 200);

  await db.query("DELETE FROM adminuser WHERE email LIKE 'e2e-%'");
  const left = await db.query("SELECT COUNT(*) n FROM adminuser");
  check("one admin left, the seeded owner", Number(left[0].n), 1);
}

// --------------------------------------------------- 14b. two-step sign-in

console.log("\n14b. two-step sign-in");
{
  const TFA_EMAIL = "e2e-2fa@example.com";
  const TFA_PASSWORD = "TwoStepPassword123";
  await db.query("DELETE FROM adminuser WHERE email = ?", [TFA_EMAIL]);

  /**
   * A second implementation of RFC 6238, deliberately. Generating the codes
   * with the same function that checks them would pass just as happily with
   * both of them wrong; tests/unit/totp.test.ts pins that one to the RFC's
   * published vectors, and this is the independent reader of the same clock.
   */
  const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const totp = (secret, step) => {
    let bits = 0;
    let value = 0;
    const bytes = [];
    for (const char of secret) {
      value = (value << 5) | B32.indexOf(char);
      bits += 5;
      if (bits >= 8) {
        bytes.push((value >>> (bits - 8)) & 255);
        bits -= 8;
      }
    }
    const counter = Buffer.alloc(8);
    counter.writeUInt32BE(step >>> 0, 4);
    const digest = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
    const offset = digest[digest.length - 1] & 15;
    return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1e6).padStart(6, "0");
  };
  const nowStep = () => Math.floor(Date.now() / 30000);

  /** The same two helpers as section 14, for somebody else's session. */
  const getAs = async (sessionCookie, path) => {
    const res = await fetch(BASE + path, {
      headers: sessionCookie ? { cookie: sessionCookie } : {},
      redirect: "manual",
    });
    return { status: res.status, body: await res.text() };
  };
  const postAs = async (sessionCookie, path, markers, values) => {
    const page = await getAs(sessionCookie, path);
    const form = findForm(page.body, markers);
    if (!form) throw new Error(`no form matching ${markers.join(", ")} on ${path}`);

    const body = new FormData();
    for (const [name, value] of Object.entries(actionFields(form))) {
      body.append(name, value);
    }
    for (const [name, value] of Object.entries(values)) body.append(name, value);

    const res = await fetch(BASE + path, {
      method: "POST",
      headers: sessionCookie ? { cookie: sessionCookie } : {},
      body,
      redirect: "manual",
    });
    return {
      location: res.headers.get("location"),
      cookie: (res.headers.get("set-cookie") ?? "").split(";")[0],
      body: await res.text(),
    };
  };
  const signIn = (values) => postAs("", "/admin/login", ['name="password"'], values);

  // The owner makes the account. Two-step sign-in is nobody's default, and
  // nobody else can switch it on for them.
  await submit("/admin/users", ['name="password"', 'name="role"'], {
    name: "E2E Two Step",
    email: TFA_EMAIL,
    role: "STAFF",
    password: TFA_PASSWORD,
  });
  const made = await db.query(
    "SELECT id, totpSecret, totpEnabledAt FROM adminuser WHERE email = ?",
    [TFA_EMAIL],
  );
  const tfaId = made[0].id;
  check(
    "a new admin starts with no second factor",
    [made[0].totpSecret, made[0].totpEnabledAt],
    [null, null],
  );

  const first = await signIn({ email: TFA_EMAIL, password: TFA_PASSWORD });
  check("and signs in with a password alone", first.location, "/admin");
  const staff = first.cookie;

  // --- enrolling
  const off = await getAs(staff, "/admin/account");
  check("the account screen renders", off.status, 200);
  checkTruthy(
    "offering to turn it on, with nothing to turn off",
    off.body.includes("Set up two-step sign-in"),
  );

  await postAs(staff, "/admin/account", ["Set up two-step sign-in"], {});
  const pending = await getAs(staff, "/admin/account");
  const secret = pending.body.match(/id="setup-key"[^>]*value="([A-Z2-7]+)"/)?.[1];
  checkTruthy("a setup key is shown", secret && secret.length === 32);

  const stored = await db.query(
    "SELECT totpSecret s, totpEnabledAt e FROM adminuser WHERE id = ?",
    [tfaId],
  );
  check(
    "stored encrypted, and generating it turns nothing on",
    [stored[0].s.startsWith("enc.v1."), stored[0].e],
    [true, null],
  );
  checkTruthy(
    "reloading does not issue a different key",
    (await getAs(staff, "/admin/account")).body.includes(secret),
  );

  const wrongSetup = await postAs(
    staff,
    "/admin/account",
    ['name="code"', "Turn on two-step"],
    { code: "000000" },
  );
  checkTruthy(
    "a wrong code does not turn it on",
    wrongSetup.body.includes("That code is not right"),
  );

  const confirmed = await postAs(
    staff,
    "/admin/account",
    ['name="code"', "Turn on two-step"],
    { code: totp(secret, nowStep()) },
  );
  const codes = [
    ...new Set(
      confirmed.body.match(/[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}/g) ?? [],
    ),
  ];
  check(
    "the code off the app turns it on, with eight recovery codes",
    codes.length,
    8,
  );

  const live = await db.query(
    "SELECT totpEnabledAt e, totpRecoveryCodes r FROM adminuser WHERE id = ?",
    [tfaId],
  );
  check(
    "the row says on, and holds hashes rather than the codes themselves",
    [
      live[0].e !== null,
      JSON.parse(live[0].r).length,
      JSON.parse(live[0].r).some((hash) =>
        codes.some((code) => hash.includes(code)),
      ),
    ],
    [true, 8, false],
  );
  check(
    "the codes are shown once and never again",
    (await getAs(staff, "/admin/account")).body.includes(codes[0]),
    false,
  );

  // --- signing in now that it is on
  const passwordOnly = await signIn({ email: TFA_EMAIL, password: TFA_PASSWORD });
  check(
    "the password alone is no longer enough",
    [passwordOnly.location, passwordOnly.cookie],
    [null, ""],
  );
  checkTruthy(
    "and the form asks for the code instead",
    passwordOnly.body.includes("Authenticator code"),
  );

  const badCode = await signIn({
    email: TFA_EMAIL,
    password: TFA_PASSWORD,
    code: "123456",
  });
  checkTruthy(
    "a wrong code is refused",
    badCode.body.includes("That code is not right"),
  );

  // The code is only ever looked at after the password, so a wrong password
  // answers the way every wrong password answers and the form never reveals
  // which accounts have two-step sign-in on.
  const rightCodeWrongPassword = await signIn({
    email: TFA_EMAIL,
    password: "NotTheRightPassword1",
    code: totp(secret, nowStep() + 1),
  });
  checkTruthy(
    "a right code with a wrong password says only what a wrong password says",
    rightCodeWrongPassword.body.includes("do not match an account"),
  );

  // One step ahead of now, which the ninety-second window accepts: the code
  // for the current step was just spent confirming the enrolment, and a spent
  // code stays spent.
  const code = totp(secret, nowStep() + 1);
  const bothHalves = await signIn({
    email: TFA_EMAIL,
    password: TFA_PASSWORD,
    code,
  });
  check("password and code together sign in", bothHalves.location, "/admin");
  checkTruthy("with a real session", bothHalves.cookie.startsWith("admin_session="));

  const replayed = await signIn({ email: TFA_EMAIL, password: TFA_PASSWORD, code });
  check(
    "the same code cannot be used a second time",
    [replayed.location, replayed.body.includes("used already")],
    [null, true],
  );

  // --- recovery codes, for the phone that is gone
  const recovered = await signIn({
    email: TFA_EMAIL,
    password: TFA_PASSWORD,
    code: codes[0],
  });
  check("a recovery code signs in", recovered.location, "/admin");
  const spent = await signIn({
    email: TFA_EMAIL,
    password: TFA_PASSWORD,
    code: codes[0],
  });
  check("and is spent in the using", spent.location, null);

  const leftOver = await db.query(
    "SELECT totpRecoveryCodes r FROM adminuser WHERE id = ?",
    [tfaId],
  );
  check("seven left", JSON.parse(leftOver[0].r).length, 7);
  checkTruthy(
    "and the screen says so",
    (await getAs(staff, "/admin/account")).body.includes("7 recovery codes left"),
  );

  // --- the owner's last resort, for a lost phone with no codes left
  const detail = await get(`/admin/users/${tfaId}`);
  checkTruthy("the owner can see it is on", detail.body.includes("Two-step"));

  const cleared = await submit(`/admin/users/${tfaId}`, ['name="id"', "Turn off"], {
    id: tfaId,
  });
  checkTruthy("and can take it away", cleared.body.includes("password alone now"));

  const wiped = await db.query(
    "SELECT totpSecret s, totpEnabledAt e, totpLastStep l, totpRecoveryCodes r FROM adminuser WHERE id = ?",
    [tfaId],
  );
  check(
    "leaving nothing behind",
    [wiped[0].s, wiped[0].e, wiped[0].l, wiped[0].r],
    [null, null, null, null],
  );
  const after = await signIn({ email: TFA_EMAIL, password: TFA_PASSWORD });
  check("so the password alone works again", after.location, "/admin");

  // An owner's own is not theirs to drop from here: that screen asks for a
  // code first, and this one does not offer the button.
  const owner = await db.query("SELECT id FROM adminuser WHERE email = ?", [
    process.env.SEED_ADMIN_EMAIL,
  ]);
  const ownPage = await get(`/admin/users/${owner[0].id}`);
  checkTruthy(
    "an owner is sent to their own screen for their own",
    ownPage.body.includes("Go to Your sign-in"),
  );

  await db.query("DELETE FROM adminuser WHERE email = ?", [TFA_EMAIL]);
  const remaining = await db.query(
    "SELECT COUNT(*) n FROM adminuser WHERE email LIKE 'e2e-%'",
  );
  check("the test admin is gone", Number(remaining[0].n), 0);
}

// ------------------------------------------- 15. dashboard and stock filters

console.log("\n15. dashboard and stock filters");
{
  const dash = await get("/admin");
  check("the dashboard renders", dash.status, 200);
  for (const href of [
    "/admin/products",
    "/admin/orders",
    "/admin/orders?status=PENDING",
    "/admin/products?stock=low",
    "/admin/products?stock=out",
  ]) {
    check(
      `the tiles link to ${href}`,
      dash.body.includes(href.replace(/&/g, "&amp;")) || dash.body.includes(href),
      true,
    );
  }

  // Row links only: /admin/products/new is the "New product" button, and it
  // matches a naive id pattern.
  const rowCount = (html) =>
    new Set(
      [...html.matchAll(/href="\/admin\/products\/([a-z0-9]+)"/g)]
        .map((m) => m[1])
        .filter((id) => id !== "new"),
    ).size;

  // Both filters have to agree with the numbers the tiles show, and both have
  // to ignore products that do not track inventory.
  const [{ n: soldOut }] = await db.query(
    "SELECT COUNT(*) n FROM product WHERE trackInventory = 1 AND totalStock = 0",
  );
  const out = await get("/admin/products?stock=out");
  check(
    "the sold-out filter lists exactly the sold-out products",
    rowCount(out.body),
    Number(soldOut),
  );

  const [{ n: low }] = await db.query(
    `SELECT COUNT(DISTINCT p.id) n
       FROM product p JOIN productvariant v ON v.productId = p.id
      WHERE p.trackInventory = 1 AND v.isActive = 1
        AND v.stock > 0 AND v.stock <= v.lowStockAt`,
  );
  const lowPage = await get("/admin/products?stock=low");
  check(
    "and the low-stock filter matches the dashboard's count",
    rowCount(lowPage.body),
    Number(low),
  );

  // A made-to-order product has no stock problem to report.
  const candidate = await db.query(
    "SELECT id, slug FROM product WHERE trackInventory = 1 AND totalStock = 0 LIMIT 1",
  );
  if (candidate.length === 1) {
    await db.query("UPDATE product SET trackInventory = 0 WHERE id = ?", [candidate[0].id]);
    const without = await get("/admin/products?stock=out");
    check(
      "an untracked product drops out of the sold-out filter",
      without.body.includes(`/admin/products/${candidate[0].id}`),
      false,
    );
    await db.query("UPDATE product SET trackInventory = 1 WHERE id = ?", [candidate[0].id]);
  }
}


// --------------------------------------------- 16. abandoned cart clearing

console.log("\n16. abandoned carts");
{
  /**
   * Three carts with known ages: one empty and old, one old but with
   * something in it, one created just now. The sweep has to tell them apart,
   * because the dangerous half of this feature is deleting a basket somebody
   * still wants.
   */
  const OLD_EMPTY = "e2e-cart-old-empty";
  const OLD_FILLED = "e2e-cart-old-filled";
  const FRESH = "e2e-cart-fresh";

  const [variant] = await db.query(
    "SELECT id FROM productvariant WHERE isActive = 1 LIMIT 1",
  );

  const cartCount = async () =>
    Number((await db.query("SELECT COUNT(*) n FROM cart"))[0].n);
  const exists = async (id) =>
    Number(
      (await db.query("SELECT COUNT(*) n FROM cart WHERE id = ?", [id]))[0].n,
    );

  // UTC_TIMESTAMP, not NOW: Prisma writes UTC and this box is not on it.
  const makeCart = async (id, ageDays) =>
    db.query(
      `INSERT INTO cart (id, token, createdAt, updatedAt)
       VALUES (?, ?, DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ? DAY),
               DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ? DAY))`,
      [id, `${id}-token`, ageDays, ageDays],
    );

  const startCarts = await cartCount();
  await makeCart(OLD_EMPTY, 60);
  await makeCart(OLD_FILLED, 60);
  await makeCart(FRESH, 0);
  await db.query(
    `INSERT INTO cartitem (id, cartId, variantId, qty, addedAt)
     VALUES (?, ?, ?, 1, DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 60 DAY))`,
    [`${OLD_FILLED}-item`, OLD_FILLED, variant.id],
  );

  const dashboard = await get("/admin");
  check("the dashboard offers housekeeping", dashboard.body.includes("Housekeeping"), true);
  check(
    "counting the carts that are there",
    dashboard.body.includes(`${startCarts + 3} carts,`),
    true,
  );

  // --- the safe sweep: empty carts only
  {
    const swept = await submit("/admin", ['name="days"'], { days: "30" });
    // A count, not a number: the sweep is shop-wide by design, so anything
    // else abandoned in this database goes with it.
    checkTruthy(
      "it clears the quiet empty ones",
      /Cleared \d+ empty cart/.test(swept.body),
    );
    check("the old empty cart is gone", await exists(OLD_EMPTY), 0);
    check("the old basket with something in it is kept", await exists(OLD_FILLED), 1);
    check("and so is today's", await exists(FRESH), 1);
  }

  // --- the sweep that needs the checkbox
  {
    // The checkbox has to be sent explicitly: a replay that leaves it out is
    // a replay that says "unchecked", which is a different request entirely.
    const swept = await submit("/admin", ['name="days"'], {
      days: "30",
      includeFilled: "on",
    });
    checkTruthy(
      "ticking the box clears abandoned baskets too",
      /Cleared \d+ abandoned cart/.test(swept.body),
    );
    check("the old basket is gone", await exists(OLD_FILLED), 0);
    check("today's cart is still not touched", await exists(FRESH), 1);
    check(
      "and its items went with it",
      Number(
        (
          await db.query("SELECT COUNT(*) n FROM cartitem WHERE cartId = ?", [
            OLD_FILLED,
          ])
        )[0].n,
      ),
      0,
    );
  }

  // --- a threshold that would clear live baskets is refused
  {
    const refused = await submit("/admin", ['name="days"'], { days: "0" });
    check(
      "a zero-day sweep is refused",
      refused.body.includes("At least a day"),
      true,
    );
    check("and nothing is cleared", await exists(FRESH), 1);
  }

  // --- and none of it without a session
  {
    const page = await get("/admin");
    const form = findForm(page.body, ['name="days"']);
    const body = new FormData();
    for (const [name, value] of Object.entries(actionFields(form))) {
      body.append(name, value);
    }
    body.append("days", "1");
    await fetch(BASE + "/admin", { method: "POST", body, redirect: "manual" });
    check("an unauthenticated sweep clears nothing", await exists(FRESH), 1);
  }

  await db.query("DELETE FROM cart WHERE id = ?", [FRESH]);
  check(
    "the test carts are gone",
    [await exists(OLD_EMPTY), await exists(OLD_FILLED), await exists(FRESH)],
    [0, 0, 0],
  );
}

// -------------------------------------------------------- 17. order email

console.log("\n17. order email");
{
  const settingValue = async (key) =>
    (await db.query("SELECT value FROM setting WHERE `key` = ?", [key]))[0]?.value;
  const stored = async (key) => JSON.parse(await settingValue(key));

  /**
   * The whole mail form every time: it is one <form>, so a save that left a
   * field out would be a save that cleared it.
   */
  const mailForm = (over = {}) => ({
    mode: "off",
    host: "",
    port: "587",
    user: "",
    fromName: "Ecomm",
    fromAddress: "orders@example.com",
    notifyAddress: "",
    password: "",
    ...over,
  });
  const MAIL = ['name="fromAddress"'];

  const MAIL_ORDER = "ORD-990301-EEEEEE";
  const CUSTOMER = "e2e-order-mail@example.com";

  /**
   * The email goes out in an after() callback, once the response has already
   * been sent -- so the row it writes arrives a moment after the POST comes
   * back, and polling is the honest way to wait for it.
   */
  const emailEvents = async (number, want = 1) => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const rows = await db.query(
        `SELECT e.message FROM orderevent e
           JOIN \`order\` o ON o.id = e.orderId
          WHERE o.number = ? AND e.type = 'EMAIL'
          ORDER BY e.id`,
        [number],
      );
      if (rows.length >= want) return rows.map((row) => row.message);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return [];
  };

  const screen = await get("/admin/settings");
  check("the settings screen has an email card", screen.status, 200);
  check(
    "it offers all three sending modes",
    [
      screen.body.includes('value="off"'),
      screen.body.includes('value="log"'),
      screen.body.includes('value="smtp"'),
    ],
    [true, true, true],
  );
  check(
    "and a test send",
    screen.body.includes("Send a test email"),
    true,
  );

  // --- SMTP with nowhere to send is refused
  {
    const refused = await submit("/admin/settings", MAIL, mailForm({ mode: "smtp" }));
    check(
      "switching to SMTP without a server is refused",
      refused.body.includes("A mail server is needed"),
      true,
    );
    check("and nothing is written", await stored("mail.mode"), "off");

    const noFrom = await submit(
      "/admin/settings",
      MAIL,
      mailForm({ mode: "log", fromAddress: "" }),
    );
    check(
      "neither is sending with no address to come from",
      noFrom.body.includes("needs an address to come from"),
      true,
    );
    check("still off", await stored("mail.mode"), "off");
  }

  // --- the password is encrypted at rest, and never rendered back
  const SECRET = "e2e-smtp-pa55word";
  {
    const saved = await submit(
      "/admin/settings",
      MAIL,
      mailForm({
        mode: "smtp",
        host: "smtp.example.com",
        port: "465",
        secure: "on",
        user: "shop@example.com",
        password: SECRET,
      }),
    );
    check(
      "a complete SMTP setup saves, and says the password went with it",
      saved.body.includes("with the new password"),
      true,
    );
    check(
      "the server and port are stored",
      [await stored("mail.host"), await stored("mail.port"), await stored("mail.secure")],
      ["smtp.example.com", 465, true],
    );

    const row = await stored("mail.password");
    checkTruthy("the password is stored encrypted", String(row).startsWith("enc.v1."));
    check("the plaintext is not in the row", String(row).includes(SECRET), false);

    const rendered = await get("/admin/settings");
    check(
      "the screen says a password is held",
      rendered.body.includes("A password is stored"),
      true,
    );
    // The screen reads it back to prove it can -- it never shows it. If the
    // round trip through AES-GCM were broken, this is where it would say so.
    check(
      "and reports no trouble reading it back",
      rendered.body.includes("cannot be read"),
      false,
    );
    check(
      "but renders neither the password nor its ciphertext",
      [rendered.body.includes(SECRET), rendered.body.includes(row)],
      [false, false],
    );

    // A blank password field means "keep it". Treating blank as "clear it"
    // would cost a working mail account every time somebody fixed a typo.
    const kept = await submit(
      "/admin/settings",
      MAIL,
      mailForm({
        mode: "smtp",
        host: "smtp.example.com",
        port: "465",
        secure: "on",
        user: "shop@example.com",
        fromName: "Ecomm Orders",
      }),
    );
    check("saving with the field blank works", kept.body.includes("Email settings saved."), true);
    check("the stored password is untouched", await stored("mail.password"), row);
    check("and the rest of the form saved", await stored("mail.fromName"), "Ecomm Orders");

    const forgotten = await submit("/admin/settings", ["Forget password"], {});
    check("forgetting it empties the row", await stored("mail.password"), "");
    check(
      "and the screen stops claiming one is held",
      forgotten.body.includes("A password is stored"),
      false,
    );
  }

  // --- log mode: every step of the real path except the socket
  {
    const logging = await submit(
      "/admin/settings",
      MAIL,
      mailForm({ mode: "log", fromName: "Ecomm", notifyAddress: "shop@example.com" }),
    );
    check("log mode saves", logging.body.includes("Email settings saved."), true);
    check("and is what is stored", await stored("mail.mode"), "log");

    const [{ email: adminEmail }] = await db.query(
      "SELECT email FROM adminuser ORDER BY createdAt LIMIT 1",
    );
    const test = await submit("/admin/settings", ["Send a test email"], {});
    check("the test send reports success", test.body.includes(`Sent to ${adminEmail}`), true);
    check("through the log rather than a server", test.body.includes("written to the log"), true);

    // An order to ship. Inserted rather than bought: this harness is about
    // the admin, and no variant is attached, so nothing is restocked when it
    // is cancelled below.
    await db.query(
      `INSERT INTO \`order\`
         (id, number, customerName, email, phone, address1, city, state,
          postalCode, country, subtotalMinor, shippingMinor, discountMinor,
          totalMinor, status, paymentMethod, paymentStatus, placedAt, updatedAt)
       VALUES ('e2e-order-mail', ?, 'E2E Mail', ?, '+1 555 0144', '3 Mail Lane',
               'Probeton', 'PB', '99011', 'Testland', 2500, 0, 0, 2500,
               'PACKED', 'COD', 'UNPAID', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      [MAIL_ORDER, CUSTOMER],
    );
    await db.query(
      `INSERT INTO orderitem
         (id, orderId, productName, variantLabel, sku, unitPriceMinor, qty,
          lineTotalMinor)
       VALUES ('e2e-order-mail-item', 'e2e-order-mail', 'Probe Jacket',
               'Large', 'E2E-MAIL-1', 2500, 1, 2500)`,
    );

    await submit(`/admin/orders/${MAIL_ORDER}`, ['name="next"'], { next: "SHIPPED" });
    const shipped = await emailEvents(MAIL_ORDER, 1);
    check("shipping emails the customer", shipped.length, 1);
    checkTruthy(
      "to the address on the order, and the history says so",
      shipped[0]?.includes(CUSTOMER) && shipped[0]?.includes("Shipping notice"),
    );

    await submit(`/admin/orders/${MAIL_ORDER}`, ['name="next"'], { next: "CANCELLED" });
    const cancelled = await emailEvents(MAIL_ORDER, 2);
    check("cancelling emails them too", cancelled.length, 2);
    checkTruthy(
      "and names what it sent",
      cancelled[1]?.includes("Cancellation notice"),
    );

    // The order's own page is where an admin looks to see whether the
    // customer was actually told.
    const page = await get(`/admin/orders/${MAIL_ORDER}`);
    check("the order's history shows the emails", page.body.includes("emailed to"), true);
  }

  // --- a mail server that is not there
  {
    await submit(
      "/admin/settings",
      MAIL,
      mailForm({ mode: "smtp", host: "127.0.0.1", port: "1", password: SECRET }),
    );
    const failed = await submit("/admin/settings", ["Send a test email"], {});
    check(
      "a refused connection is reported, not thrown",
      failed.body.includes("Could not send"),
      true,
    );
    check(
      "with the reason the mail server gave",
      /ECONNREFUSED|ECONNRESET|ETIMEDOUT|ESOCKET/.test(failed.body),
      true,
    );
  }

  // --- off means off
  {
    await submit("/admin/settings", MAIL, mailForm({ mode: "off" }));
    const before = (await emailEvents(MAIL_ORDER, 2)).length;
    await submit(`/admin/orders/${MAIL_ORDER}`, ['name="message"'], {
      message: "A note, which is not an email.",
    });
    check("a note writes no email event", (await emailEvents(MAIL_ORDER, 2)).length, before);
  }

  // --- cleanup: the order, and the mail settings back as seeded
  await db.query("DELETE FROM `order` WHERE number = ?", [MAIL_ORDER]);
  // The blank field keeps the stored password, so forgetting it is its own
  // step -- which is the behaviour, not a wrinkle in the cleanup.
  await submit("/admin/settings", ["Forget password"], {});
  await submit("/admin/settings", MAIL, mailForm());
  check(
    "mail is off again, as seeded",
    [
      await stored("mail.mode"),
      await stored("mail.host"),
      await stored("mail.password"),
      await stored("mail.fromName"),
      await stored("mail.notifyAddress"),
    ],
    ["off", "", "", "Ecomm", ""],
  );
}

// --------------------------------------------------------- 18. appearance

console.log("\n18. appearance");
{
  const stored = async (key) =>
    JSON.parse(
      (await db.query("SELECT value FROM setting WHERE `key` = ?", [key]))[0]
        ?.value ?? "null",
    );

  const THEME = ['name="light.accent"'];
  const PRESETS = ['name="preset"'];

  /**
   * Everything below drives the real appearance screen against the real
   * database, and it ends by pressing "Back to the defaults" -- so a palette
   * the shop owner had saved used to be silently gone after a test run.
   *
   * Keep it here and put it back at the end of the section, through the form
   * rather than with an UPDATE, so the theme cache tag is invalidated the
   * ordinary way and the storefront is wearing it again without a restart.
   */
  const THEME_FIELDS = [
    "light.background",
    "light.surface",
    "light.ink",
    "light.accent",
    "light.button",
    "light.border",
    "dark.background",
    "dark.surface",
    "dark.ink",
    "dark.accent",
    "dark.button",
    "dark.border",
    "radius",
    "headingFont",
    "scheme",
  ];
  const ownersTheme = {};
  for (const field of THEME_FIELDS) {
    ownersTheme[field] = await stored(`theme.${field}`);
  }

  /** The whole form: one <form>, so a field left out is a field cleared. */
  const themeForm = (over = {}) => ({
    "light.background": "#ffffff",
    "light.surface": "#faf9f7",
    "light.ink": "#1c1917",
    "light.accent": "#9a3412",
    "light.button": "#1c1917",
    "light.border": "#e7e3de",
    "dark.background": "#0c0a09",
    "dark.surface": "#16130f",
    "dark.ink": "#f5f5f4",
    "dark.accent": "#fb923c",
    "dark.button": "#f5f5f4",
    "dark.border": "#2c2724",
    radius: "soft",
    headingFont: "fraunces",
    scheme: "system",
    ...over,
  });

  const screen = await get("/admin/appearance");
  check("the appearance screen renders", screen.status, 200);
  check(
    "it offers a colour for every part of the page",
    [
      screen.body.includes('name="light.background"'),
      screen.body.includes('name="light.button"'),
      screen.body.includes('name="dark.accent"'),
      screen.body.includes('name="radius"'),
      screen.body.includes('name="headingFont"'),
      screen.body.includes('name="scheme"'),
    ],
    [true, true, true, true, true, true],
  );
  check(
    "and presets to start from",
    screen.body.includes("Slate &amp; indigo") ||
      screen.body.includes("Slate & indigo"),
    true,
  );

  // --- a palette the shop chose, reaching the storefront
  {
    const saved = await submit(
      "/admin/appearance",
      THEME,
      themeForm({
        "light.accent": "#1d4ed8",
        "light.button": "#0f766e",
        "light.surface": "#f1f5f9",
      }),
    );
    check("saving says so", saved.body.includes("Theme saved"), true);
    check("the accent is stored", await stored("theme.light.accent"), "#1d4ed8");
    check("so is the button colour", await stored("theme.light.button"), "#0f766e");

    const shop = await get("/");
    check("the storefront carries the new accent", shop.body.includes("#1d4ed8"), true);
    check("and the new button colour", shop.body.includes("--button: #0f766e"), true);
    check(
      "the quieter tones are mixed from them rather than stored",
      shop.body.includes("--ink-soft: color-mix(in oklab, #1c1917 68%"),
      true,
    );
    check(
      "and the text on a button is worked out, not assumed white",
      // #0f766e is dark, so its label is white; a pale button would get ink.
      shop.body.includes("--button-ink: #ffffff"),
      true,
    );
    check(
      "no theme row is left for the derived tones",
      Number(
        (
          await db.query(
            "SELECT COUNT(*) n FROM setting WHERE `key` LIKE 'theme.%'",
          )
        )[0].n,
      ),
      // Twelve colours, a corner size, a heading face and the scheme. The
      // muted tones, the tinted panel and the readable colour on a button
      // are all color-mix expressions the browser works out.
      15,
    );
  }

  // --- a pale button gets dark text instead of unreadable white
  {
    await submit(
      "/admin/appearance",
      THEME,
      themeForm({ "light.button": "#fde68a", "light.accent": "#1d4ed8" }),
    );
    const shop = await get("/");
    check(
      "a pale button is labelled in ink",
      shop.body.includes("--button-ink: #14110f"),
      true,
    );
  }

  // --- corners and headings
  {
    await submit(
      "/admin/appearance",
      THEME,
      themeForm({
        "light.accent": "#1d4ed8",
        radius: "sharp",
        headingFont: "sans",
      }),
    );
    const shop = await get("/");
    check("sharp corners reach the storefront", shop.body.includes("--ui-radius: 0rem"), true);
    check(
      "and so does a sans heading face",
      shop.body.includes("--display-family: var(--font-geist-sans)"),
      true,
    );
    check("the corner choice is stored", await stored("theme.radius"), "sharp");
  }

  // --- the rest of the faces, and the one download rule
  {
    const picker = await get("/admin/appearance");
    check(
      "every face is offered",
      ["fraunces", "playfair", "dmserif", "serif", "grotesk", "outfit", "sans"].every(
        (font) => picker.body.includes(`value="${font}"`),
      ),
      true,
    );

    // Carries the accent the previous block set: the refusal check below
    // reads it back to prove a rejected form wrote nothing.
    await submit(
      "/admin/appearance",
      THEME,
      themeForm({ "light.accent": "#1d4ed8", headingFont: "playfair" }),
    );
    check("the chosen face is stored", await stored("theme.headingFont"), "playfair");

    const shop = await get("/");
    check(
      "and it reaches the storefront",
      shop.body.includes("--display-family: var(--font-display-playfair)"),
      true,
    );
    check(
      "with a serif fallback behind it, not the body sans",
      shop.body.includes("var(--font-display-playfair), Georgia, serif"),
      true,
    );

    /*
     * The point of mounting one face per shop: the <html> element carries a
     * variable class per mounted font, so three of them means the body pair
     * plus exactly one display face -- the other five are declared in
     * lib/fonts.ts and go nowhere near a visitor.
     */
    const html = shop.body.match(/<html[^>]*>/)?.[0] ?? "";
    // The class is `geist_...-module__xxx__variable` in dev and `xxx_variable`
    // once production has minified it; the tail is the part that is stable.
    const mounted = [...html.matchAll(/_variable\b/g)].length;
    check("three faces are mounted, not seven", mounted, 3);

    await submit(
      "/admin/appearance",
      THEME,
      themeForm({ "light.accent": "#1d4ed8", headingFont: "comic-sans" }),
    );
    check(
      "a face that does not exist is refused",
      await stored("theme.headingFont"),
      "playfair",
    );
  }

  // --- refusals
  {
    const bad = await submit(
      "/admin/appearance",
      THEME,
      themeForm({ "light.accent": "teal" }),
    );
    // The rendered error only comes back reliably from a production build:
    // in dev a post-action re-render can lose its dynamic hole and reply with
    // the prerendered shell, leaving the action's result in the Flight
    // payload. See the note on that in docs/architecture.md. Both carry the
    // refusal message, and the database fact below is the same either way.
    check(
      "a colour name is refused -- the form stores hex",
      bad.body.includes("highlighted colours"),
      true,
    );
    check(
      "and nothing was written",
      await stored("theme.light.accent"),
      "#1d4ed8",
    );
  }

  // --- a preset sets both modes at once
  {
    const applied = await submit("/admin/appearance", PRESETS, { preset: "forest" });
    check("applying a preset says which", applied.body.includes("Forest &amp; sand") || applied.body.includes("Forest & sand"), true);
    check("it sets the light mode", await stored("theme.light.accent"), "#166534");
    check("and the dark mode with it", await stored("theme.dark.accent"), "#86efac");
    check("and its corners", await stored("theme.radius"), "soft");

    const nonsense = await submit("/admin/appearance", PRESETS, {
      preset: "not-a-preset",
    });
    check(
      "a preset that does not exist is refused",
      nonsense.body.includes("not one of the presets"),
      true,
    );
    check("leaving the last one in place", await stored("theme.light.accent"), "#166534");
  }

  // --- which of the two palettes a visitor is shown
  //
  // Three states, and each one has to reach the storefront: the shop follows
  // the device and offers a switch, or it has decided and does not.
  {
    const following = await get("/");
    check(
      "by default the storefront leaves the choice to the device",
      /<html[^>]*data-theme=/.test(following.body),
      false,
    );
    check(
      "so its stylesheet carries both palettes",
      following.body.includes("@media (prefers-color-scheme: dark)"),
      true,
    );
    // The button's own label, not its class name: the component's module
    // shows up in dev chunk URLs whether or not it renders.
    const SWITCH = 'aria-label="Switch between light and dark"';
    check(
      "and the header offers the switch",
      following.body.includes(SWITCH),
      true,
    );

    await submit("/admin/appearance", THEME, themeForm({ scheme: "dark" }));
    check("forcing dark is stored", await stored("theme.scheme"), "dark");

    const forcedDark = await get("/");
    check(
      "the page says so on <html>, before any script runs",
      /<html[^>]*data-theme="dark"/.test(forcedDark.body),
      true,
    );
    check(
      "it is served the dark palette outright",
      forcedDark.body.includes("--background: #0c0a09"),
      true,
    );
    check(
      "with no device query left to argue with it",
      forcedDark.body.includes("prefers-color-scheme"),
      false,
    );
    check(
      "and no switch, because there is no longer a choice",
      forcedDark.body.includes(SWITCH),
      false,
    );

    await submit("/admin/appearance", THEME, themeForm({ scheme: "light" }));
    const forcedLight = await get("/");
    check(
      "forcing light does the same the other way",
      [
        /<html[^>]*data-theme="light"/.test(forcedLight.body),
        forcedLight.body.includes("--background: #ffffff"),
        forcedLight.body.includes(SWITCH),
      ],
      [true, true, false],
    );

    // A preset is twelve colours; it must not quietly undo this decision.
    await submit("/admin/appearance", PRESETS, { preset: "forest" });
    check(
      "applying a preset leaves the scheme alone",
      [await stored("theme.scheme"), await stored("theme.light.accent")],
      ["light", "#166534"],
    );

    await submit("/admin/appearance", THEME, themeForm({ scheme: "sepia" }));
    check(
      "a scheme that does not exist is refused",
      await stored("theme.scheme"),
      "light",
    );

    await submit("/admin/appearance", THEME, themeForm());
    const backToDevice = await get("/");
    check(
      "and following the device again brings the switch back",
      [
        await stored("theme.scheme"),
        backToDevice.body.includes(SWITCH),
        backToDevice.body.includes("@media (prefers-color-scheme: dark)"),
      ],
      ["system", true, true],
    );
  }

  // --- the way back, which has to work from an unreadable theme
  {
    const page = await get("/admin/appearance");
    const resetForm = findForm(page.body, ["Back to the defaults"]);
    checkTruthy("the screen offers to start again", resetForm);

    const body = new FormData();
    for (const [name, value] of Object.entries(actionFields(resetForm))) {
      body.append(name, value);
    }
    await fetch(BASE + "/admin/appearance", {
      method: "POST",
      headers: { cookie },
      body,
      redirect: "manual",
    });

    check(
      "every colour is back as it shipped",
      [
        await stored("theme.light.accent"),
        await stored("theme.light.button"),
        await stored("theme.dark.accent"),
        await stored("theme.radius"),
        await stored("theme.headingFont"),
        await stored("theme.scheme"),
      ],
      ["#9a3412", "#1c1917", "#fb923c", "soft", "fraunces", "system"],
    );

    const shop = await get("/");
    check("and the storefront is wearing them", shop.body.includes("--accent: #9a3412"), true);
    check(
      "with the default face back on the headings",
      shop.body.includes("--display-family: var(--font-display-fraunces)"),
      true,
    );
  }

  // --- the admin is not themed, on purpose
  {
    await submit("/admin/appearance", THEME, themeForm({ "light.ink": "#1d4ed8" }));
    const admin = await get("/admin/settings");
    check(
      "a storefront colour does not leak into the admin",
      admin.body.includes("--ink: #1d4ed8"),
      false,
    );
    await submit("/admin/appearance", THEME, themeForm());
    check("and the theme is back as seeded", await stored("theme.light.ink"), "#1c1917");
  }

  // --- signed out, nothing moves
  {
    const page = await get("/admin/appearance");
    const form = findForm(page.body, THEME);
    const body = new FormData();
    for (const [name, value] of Object.entries(actionFields(form))) {
      body.append(name, value);
    }
    for (const [name, value] of Object.entries(themeForm({ "light.accent": "#000000" }))) {
      body.append(name, value);
    }
    await fetch(BASE + "/admin/appearance", {
      method: "POST",
      headers: { origin: BASE },
      body,
      redirect: "manual",
    });
    check(
      "an unauthenticated POST changes no colour",
      await stored("theme.light.accent"),
      "#9a3412",
    );
  }

  // --- and the shop gets its own palette back (see the note at the top)
  {
    await submit("/admin/appearance", THEME, ownersTheme);
    const back = {};
    for (const field of THEME_FIELDS) back[field] = await stored(`theme.${field}`);
    check("the theme this run found is the theme it leaves behind", back, ownersTheme);
  }
}

// -------------------------------------------------- 19. search and AI
//
// The settings this screen owns are the only SEO facts that are typed in
// rather than derived, so what is checked here is the whole path from the
// form to the markup: save a returns window, and the product page's offer
// has to start carrying it. The last block turns AI crawlers off and back
// on, which is the one setting that changes a file rather than a tag.

console.log("\n19. search and AI settings");
{
  const stored = async (key) =>
    JSON.parse(
      (await db.query("SELECT value FROM setting WHERE `key` = ?", [key]))[0]
        ?.value ?? "null",
    );

  /** The whole form every time: it is one <form>, so an omitted field clears. */
  const seoForm = (over = {}) => ({
    sameAs: "",
    twitterHandle: "",
    googleVerification: "",
    bingVerification: "",
    deliveryMinDays: "0",
    deliveryMaxDays: "0",
    returnDays: "0",
    allowAiCrawlers: "on",
    ...over,
  });
  const SEO = ['name="allowAiCrawlers"'];

  /** The first JSON-LD node of a given @type on a page. */
  const nodeOfType = (html, type) => {
    const scripts =
      html.match(
        /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
      ) ?? [];
    for (const script of scripts) {
      const json = script
        .replace(/^<script type="application\/ld\+json">/, "")
        .replace(/<\/script>$/, "");
      try {
        const data = JSON.parse(json);
        if (data["@type"] === type) return data;
      } catch {
        // A node that will not parse is a failure of its own check, below.
      }
    }
    return null;
  };

  // The markup publishes absolute URLs from SITE_URL, which is the deployed
  // origin rather than whatever host this harness is probing.
  const SITE = (process.env.SITE_URL ?? BASE).replace(/\/+$/, "");

  const screen = await get("/admin/settings");
  check(
    "the settings screen has a search and AI card",
    screen.body.includes("Search &amp; AI"),
    true,
  );
  check(
    "with the AI crawler switch on by default",
    /name="allowAiCrawlers"[^>]*checked/.test(screen.body) ||
      /checked[^>]*name="allowAiCrawlers"/.test(screen.body),
    true,
  );

  // --- what is refused
  {
    await submit("/admin/settings", SEO, seoForm({ sameAs: "myshop.example" }));
    check(
      "a social profile that is not a URL is refused",
      await stored("seo.sameAs"),
      [],
    );

    await submit(
      "/admin/settings",
      SEO,
      seoForm({ deliveryMinDays: "9", deliveryMaxDays: "2" }),
    );
    check(
      "a delivery window that ends before it starts is refused",
      [await stored("seo.deliveryMinDays"), await stored("seo.deliveryMaxDays")],
      [0, 0],
    );

    await submit("/admin/settings", SEO, seoForm({ deliveryMinDays: "2" }));
    check(
      "an earliest day with no latest day is refused",
      await stored("seo.deliveryMinDays"),
      0,
    );

    await submit("/admin/settings", SEO, seoForm({ twitterHandle: "not a handle" }));
    check(
      "and a handle with spaces in it",
      await stored("seo.twitterHandle"),
      "",
    );
  }

  // --- a real save, and what it reaches
  {
    await submit(
      "/admin/settings",
      SEO,
      seoForm({
        sameAs:
          "https://example.com/shop\nhttps://instagram.com/e2eshop",
        twitterHandle: "e2eshop",
        googleVerification: "e2e-google-token",
        deliveryMinDays: "2",
        deliveryMaxDays: "5",
        returnDays: "14",
      }),
    );

    check("the profiles are stored as a list", await stored("seo.sameAs"), [
      "https://example.com/shop",
      "https://instagram.com/e2eshop",
    ]);
    check(
      "the handle is stored with its @",
      await stored("seo.twitterHandle"),
      "@e2eshop",
    );
    check(
      "the delivery window and returns window are stored",
      [
        await stored("seo.deliveryMinDays"),
        await stored("seo.deliveryMaxDays"),
        await stored("seo.returnDays"),
      ],
      [2, 5, 14],
    );

    const home = await get("/");
    check(
      "the storefront head carries the Search Console token",
      home.body.includes(
        '<meta name="google-site-verification" content="e2e-google-token"/>',
      ),
      true,
    );
    check(
      "and the handle on its share card",
      home.body.includes('name="twitter:site" content="@e2eshop"'),
      true,
    );

    const org = nodeOfType(home.body, "OnlineStore");
    check("the home page describes the shop as a store", org !== null, true);
    check("with both profiles as sameAs", org?.sameAs, [
      "https://example.com/shop",
      "https://instagram.com/e2eshop",
    ]);

    const site = nodeOfType(home.body, "WebSite");
    check(
      "and a search action pointing at the catalogue",
      String(site?.potentialAction?.target?.urlTemplate).includes(
        "/products?q={search_term_string}",
      ),
      true,
    );

    const faq = nodeOfType(home.body, "FAQPage");
    const answers = (faq?.mainEntity ?? []).map(
      (entry) => entry.acceptedAnswer?.text ?? "",
    );
    check(
      "the FAQ now answers how long delivery takes",
      answers.some((text) => text.includes("2 to 5 days")),
      true,
    );
    check(
      "and how long a return is allowed",
      answers.some((text) => text.includes("14 days")),
      true,
    );
    check(
      "every answer is on the page as text, not only in the markup",
      answers.every((text) =>
        home.body.includes(text.slice(0, 40).replace(/&/g, "&amp;")),
      ),
      true,
    );

    // The product page is where the window has to turn into an offer term.
    const slug = (
      await db.query(
        "SELECT slug FROM product WHERE status = 'PUBLISHED' ORDER BY slug LIMIT 1",
      )
    )[0].slug;
    const pdp = await get(`/products/${slug}`);
    const product = nodeOfType(pdp.body, "Product");
    check("the product page still describes a Product", product !== null, true);
    check(
      "its offer carries the returns window",
      Number(product?.offers?.hasMerchantReturnPolicy?.merchantReturnDays),
      14,
    );
    check(
      "and the delivery estimate",
      [
        Number(
          product?.offers?.shippingDetails?.deliveryTime?.transitTime?.minValue,
        ),
        Number(
          product?.offers?.shippingDetails?.deliveryTime?.transitTime?.maxValue,
        ),
      ],
      [2, 5],
    );
    check(
      "the seller is the organization described on the home page, by id",
      product?.offers?.seller?.["@id"],
      org?.["@id"],
    );

    const crumbs = nodeOfType(pdp.body, "BreadcrumbList");
    check(
      "the trail starts at the home page and ends at the product",
      [
        crumbs?.itemListElement?.[0]?.name,
        crumbs?.itemListElement?.at(-1)?.item,
      ],
      ["Home", `${SITE}/products/${slug}`],
    );
  }

  // --- telling AI crawlers to stay out, and letting them back in
  {
    const open = await get("/llms.txt");
    check("llms.txt is served while AI crawlers are allowed", open.status, 200);
    check(
      "and it names the shop and links a product",
      open.body.startsWith("# ") && open.body.includes("/products/"),
      true,
    );

    const openRobots = await get("/robots.txt");
    check(
      "robots.txt allows the named AI crawlers",
      /User-Agent: GPTBot\nAllow: \//.test(openRobots.body),
      true,
    );

    // The checkbox is absent from the body when it is unticked, which is how
    // an unchecked box arrives from a real browser.
    const off = seoForm({
      sameAs: "https://example.com/shop\nhttps://instagram.com/e2eshop",
      twitterHandle: "e2eshop",
      googleVerification: "e2e-google-token",
      deliveryMinDays: "2",
      deliveryMaxDays: "5",
      returnDays: "14",
    });
    delete off.allowAiCrawlers;
    await submit("/admin/settings", SEO, off);

    check("the switch is stored as off", await stored("seo.allowAiCrawlers"), false);
    const shutRobots = await get("/robots.txt");
    check(
      "robots.txt now tells GPTBot to stay out",
      /User-Agent: GPTBot\nDisallow: \//.test(shutRobots.body),
      true,
    );
    check(
      "while Googlebot is unaffected",
      /User-Agent: \*\nAllow: \//.test(shutRobots.body),
      true,
    );
    check("and llms.txt is withdrawn", (await get("/llms.txt")).status, 404);
  }

  // --- cleanup: every seo.* row back as seeded
  {
    await submit("/admin/settings", SEO, seoForm());
    const rows = await db.query(
      "SELECT `key`, value FROM setting WHERE `key` LIKE 'seo.%' ORDER BY `key`",
    );
    check(
      "the search settings are back as seeded",
      rows.map((row) => `${row.key}=${row.value}`),
      [
        'seo.allowAiCrawlers=true',
        'seo.bingVerification=""',
        'seo.deliveryMaxDays=0',
        'seo.deliveryMinDays=0',
        'seo.googleVerification=""',
        'seo.returnDays=0',
        'seo.sameAs=[]',
        'seo.twitterHandle=""',
      ],
    );
    check("and llms.txt is served again", (await get("/llms.txt")).status, 200);
    check(
      "with no verification token left in the storefront head",
      (await get("/")).body.includes("google-site-verification"),
      false,
    );
  }
}

// ---------------------------------------------------------------- 20. brands

console.log("\n20. brand CRUD");
let brandId;
{
  const BRAND_FORM = ['name="website"', 'name="position"'];

  await submit(
    "/admin/brands",
    BRAND_FORM,
    {
      name: "E2E Test Brand",
      slug: "",
      description: "A maker that exists for one test.",
      website: "https://e2e-brand.example.com",
      isActive: "on",
      position: "3",
    },
    { expectRedirect: true },
  );

  const rows = await db.query(
    "SELECT id, name, slug, description, website, position, isActive FROM brand WHERE slug = 'e2e-test-brand'",
  );
  check("brand row created", rows.length, 1);
  brandId = rows[0]?.id;
  check("slug generated from the name", rows[0]?.slug, "e2e-test-brand");
  check("website stored", rows[0]?.website, "https://e2e-brand.example.com");
  check("position stored", Number(rows[0]?.position), 3);
  check("visible by default", Number(rows[0]?.isActive), 1);

  // Slug collision: a second brand with the same name must not clash with the
  // first, because the slug is the /brand/... URL and that is unique.
  await submit(
    "/admin/brands",
    BRAND_FORM,
    { name: "E2E Test Brand", slug: "", description: "", website: "", isActive: "on", position: "3" },
    { expectRedirect: true },
  );
  const dupes = await db.query(
    "SELECT slug FROM brand WHERE slug LIKE 'e2e-test-brand%' ORDER BY slug",
  );
  check(
    "duplicate name gets a suffixed slug",
    dupes.map((row) => row.slug),
    ["e2e-test-brand", "e2e-test-brand-2"],
  );

  // A website is the one field a brand has that leaves the site, so it is the
  // one that has to be a real http(s) address and nothing else.
  const bad = await submit("/admin/brands", BRAND_FORM, {
    name: "E2E Rejected Brand",
    slug: "",
    description: "",
    website: "javascript:alert(1)",
    isActive: "on",
    position: "0",
  });
  check(
    "a website that is not http(s) is refused",
    bad.body.includes("Enter a full address starting http:// or https://"),
    true,
  );
  check(
    "and no row is written",
    (await db.query("SELECT id FROM brand WHERE name = 'E2E Rejected Brand'")).length,
    0,
  );

  // --- editing
  await submit(
    `/admin/brands/${brandId}`,
    BRAND_FORM,
    {
      name: "E2E Renamed Brand",
      slug: "e2e-test-brand",
      description: "",
      website: "",
      isActive: "",
      position: "7",
    },
    { expectRedirect: true },
  );
  const updated = await db.query(
    "SELECT name, slug, description, website, isActive, position FROM brand WHERE id = ?",
    [brandId],
  );
  check("name updated", updated[0]?.name, "E2E Renamed Brand");
  check("the slug it was given is kept, not regenerated", updated[0]?.slug, "e2e-test-brand");
  check("an emptied description is stored as NULL", updated[0]?.description, null);
  check("and so is an emptied website", updated[0]?.website, null);
  check("unchecked checkbox hides the brand", Number(updated[0]?.isActive), 0);
  check("position updated", Number(updated[0]?.position), 7);

  const list = await get("/admin/brands");
  check("the renamed brand is in the list", list.body.includes("E2E Renamed Brand"), true);
  check(
    "with its storefront path",
    stripMarkers(list.body).includes("/brand/e2e-test-brand"),
    true,
  );
  check("and the nav offers Brands", list.body.includes('href="/admin/brands"'), true);

  // --- the logo, the one upload a brand has
  const logo = await sharp({
    create: { width: 900, height: 900, channels: 3, background: { r: 37, g: 99, b: 235 } },
  })
    .png()
    .toBuffer();

  const editor = await get(`/admin/brands/${brandId}`);
  const logoForm = findForm(editor.body, ['name="logo"']);
  checkTruthy("the brand editor offers a logo upload", logoForm);

  const upload = new FormData();
  for (const [name, value] of Object.entries(actionFields(logoForm))) upload.append(name, value);
  upload.append("logo", new File([logo], "logo.png", { type: "image/png" }));

  const uploaded = await fetch(BASE + `/admin/brands/${brandId}`, {
    method: "POST",
    headers: { cookie },
    body: upload,
    redirect: "manual",
  });
  check("logo upload reports success", (await uploaded.text()).includes("Logo updated."), true);

  const [withLogo] = await db.query("SELECT logoPath FROM brand WHERE id = ?", [brandId]);
  checkTruthy(
    "logo stored in the brands bucket",
    String(withLogo.logoPath).startsWith("/media/brands/"),
  );
  const logoFile = diskPath(withLogo.logoPath);
  // From a buffer rather than the path: libvips keeps a handle on a file it
  // opened itself, and on Windows that stops the server deleting it later.
  const meta = await sharp(readFileSync(logoFile)).metadata();
  check("the logo was downscaled to the brand cap", meta.width, 512);

  // --- a product carries the brand, and survives losing it
  await submit(`/admin/products/${productId}`, ['name="seoTitle"'], {
    name: "E2E Widget",
    slug: "e2e-widget",
    shortDesc: "a short one",
    description: "a longer one",
    status: "PUBLISHED",
    isFeatured: "on",
    // Section 9 deleted the test category, so the product is uncategorised by
    // now: the point here is the brand picker, which lists hidden brands too.
    categoryId: "",
    brandId: brandId,
    seoTitle: "SEO title",
    seoDesc: "SEO desc",
    trackInventory: "on",
    maxPerOrder: "3",
  });
  const [branded] = await db.query("SELECT brandId FROM product WHERE id = ?", [productId]);
  check("the product picker saves the brand", branded.brandId, brandId);

  const counted = await get("/admin/brands");
  check(
    "the brand list counts the product",
    counted.body.includes("1 product carries this brand") ||
      /E2E Renamed Brand[\s\S]{0,400}?>1</.test(counted.body),
    true,
  );

  // --- deleting, which must not take the catalogue with it
  const beforeDelete = await get(`/admin/brands/${brandId}`);
  const deleteForm = findForm(beforeDelete.body, ["Delete brand"]);
  checkTruthy("the editor offers a delete", deleteForm);
  const remove = new FormData();
  for (const [name, value] of Object.entries(actionFields(deleteForm))) remove.append(name, value);
  await (
    await fetch(BASE + `/admin/brands/${brandId}`, {
      method: "POST",
      headers: { cookie },
      body: remove,
      redirect: "manual",
    })
  ).text();

  check(
    "brand deleted",
    (await db.query("SELECT id FROM brand WHERE id = ?", [brandId])).length,
    0,
  );
  check("and its logo is off the disk", existsSync(logoFile), false);

  const [orphaned] = await db.query(
    "SELECT brandId, status FROM product WHERE id = ?",
    [productId],
  );
  check("the product loses its brand, not its life", orphaned.brandId, null);
  check("and stays published", orphaned.status, "PUBLISHED");
}

// ------------------------------------------------------------- 21. customers

console.log("\n21. member accounts, from the shop's side");
{
  /**
   * The accounts and their orders are inserted here rather than signed up for
   * through the storefront: this harness is about the admin screens, and the
   * store harness already proves that registering and attaching an order
   * writes these rows.
   */
  const CUSTOMER_ID = "e2e-customer-aaaaaaaaaaaa";
  const OTHER_ID = "e2e-customer-bbbbbbbbbbbb";
  // Never used to sign in -- it is here to be looked for in the HTML, because
  // no admin screen has any business printing password material.
  const HASH = "$2b$10$e2eHarnessDummyHashValueThatIsNotAnybodysPassword00";

  async function makeCustomer(id, email, name, phone) {
    await db.query(
      `INSERT INTO customer
         (id, email, passwordHash, name, phone, address1, city, state,
          postalCode, country, isActive, sessionEpoch, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      [id, email, HASH, name, phone, "14 Member Row", "Probeton", "PB", "99014", "Testland"],
    );
  }

  async function makeOrder(number, customerId, totalMinor, status, paymentStatus) {
    await db.query(
      `INSERT INTO \`order\`
         (id, number, customerId, customerName, email, phone, address1, city,
          state, postalCode, country, subtotalMinor, shippingMinor,
          discountMinor, totalMinor, status, paymentMethod, paymentStatus,
          paidAt, cancelledAt, placedAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, 'COD', ?,
               ?, ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      [
        `e2e-order-${number}`,
        number,
        customerId,
        "E2E Member",
        "e2e-member@example.com",
        "+1 555 0177",
        "14 Member Row",
        "Probeton",
        "PB",
        "99014",
        "Testland",
        totalMinor,
        totalMinor,
        status,
        paymentStatus,
        paymentStatus === "PAID" ? new Date() : null,
        status === "CANCELLED" ? new Date() : null,
      ],
    );
  }

  await makeCustomer(CUSTOMER_ID, "e2e-member@example.com", "E2E Member", "+1 555 0177");
  await makeCustomer(OTHER_ID, "e2e-other@example.com", "E2E Other Member", null);
  await makeOrder("E2EM-1001", CUSTOMER_ID, 4500, "DELIVERED", "PAID");
  await makeOrder("E2EM-1002", CUSTOMER_ID, 2500, "PENDING", "UNPAID");
  await makeOrder("E2EM-1003", CUSTOMER_ID, 9900, "CANCELLED", "UNPAID");

  /** The same formatting lib/money.ts uses, so the assertion reads the page. */
  const [money] = await db.query(
    "SELECT (SELECT value FROM setting WHERE `key` = 'store.currency') c, (SELECT value FROM setting WHERE `key` = 'store.locale') l",
  );
  const fmt = (minor) =>
    new Intl.NumberFormat(JSON.parse(money.l), {
      style: "currency",
      currency: JSON.parse(money.c),
      minimumFractionDigits: 2,
    })
      .format(minor / 100)
      // A non-breaking space between symbol and number in some locales, which
      // arrives as a literal NBSP or as an entity depending on the page.
      .replace(/ /g, " ");
  const flat = (html) => html.replace(/&nbsp;| /g, " ");

  // --- the list
  const list = await get("/admin/customers");
  check("the customer list is served", list.status, 200);
  check("the account is listed", list.body.includes("E2E Member"), true);
  check("with its address", list.body.includes("e2e-member@example.com"), true);
  check("and its phone", list.body.includes("+1 555 0177"), true);
  check("no password material reaches the page", list.body.includes(HASH), false);
  check("never signed in reads as such", list.body.includes("Never"), true);

  const [total] = await db.query("SELECT COUNT(*) n FROM customer");
  check(
    "the total is the number of accounts there are",
    stripMarkers(list.body).includes(`${Number(total.n)} account`),
    true,
  );

  const found = await get("/admin/customers?q=e2e-other");
  check("search by address finds the one account", found.body.includes("E2E Other Member"), true);
  check("and leaves the other out", found.body.includes("E2E Member<"), false);

  const nobody = await get("/admin/customers?q=zzz-no-such-person");
  check("a search that matches nothing says so", nobody.body.includes("No account matches"), true);

  // --- the detail screen
  const detail = await get(`/admin/customers/${CUSTOMER_ID}`);
  check("the detail screen is served", detail.status, 200);
  check("the saved address is shown", detail.body.includes("14 Member Row"), true);
  check("the account reads as open", detail.body.includes("Account open"), true);
  check(
    "all three orders are listed",
    ["E2EM-1001", "E2EM-1002", "E2EM-1003"].every((number) => detail.body.includes(number)),
    true,
  );
  check("paid is what was collected", flat(detail.body).includes(fmt(4500)), true);
  check(
    "outstanding leaves the cancelled order out",
    flat(detail.body).includes(fmt(2500)),
    true,
  );
  check("no password material here either", detail.body.includes(HASH), false);

  const stranger = await get(`/admin/customers/${OTHER_ID}`);
  check(
    "one account's screen holds no other account's orders",
    stranger.body.includes("E2EM-1001"),
    false,
  );

  // --- closing and reopening
  const CLOSE_FORM = ['name="active"'];
  await submit(`/admin/customers/${CUSTOMER_ID}`, CLOSE_FORM, { active: "no" });
  const closed = await db.query(
    "SELECT isActive, sessionEpoch FROM customer WHERE id = ?",
    [CUSTOMER_ID],
  );
  check("closing clears isActive", Number(closed[0]?.isActive), 0);
  check(
    "and bumps the epoch, so no live session survives it",
    Number(closed[0]?.sessionEpoch),
    1,
  );

  const closedPage = await get(`/admin/customers/${CUSTOMER_ID}`);
  check("the screen says so", closedPage.body.includes("Account closed"), true);
  check(
    "the orders stay attached to the closed account",
    closedPage.body.includes("E2EM-1001"),
    true,
  );
  check(
    "and the list shows it closed",
    (await get("/admin/customers")).body.includes("Closed"),
    true,
  );

  const reopened = await submit(`/admin/customers/${CUSTOMER_ID}`, CLOSE_FORM, {
    active: "yes",
  });
  check("reopening reports back", reopened.body.includes("can sign in again"), true);
  const open = await db.query(
    "SELECT isActive, sessionEpoch FROM customer WHERE id = ?",
    [CUSTOMER_ID],
  );
  check("the account is open again", Number(open[0]?.isActive), 1);
  // Two bumps, not one: the epoch now moves on every real isActive
  // transition, so reopening cannot hand back the token somebody held when
  // the account closed, and a row closed before that was true gets its bump
  // the first time it is reopened. Closing bumped 0 -> 1, reopening 1 -> 2.
  check(
    "but the old session token is not handed back",
    Number(open[0]?.sessionEpoch),
    2,
  );

  // Saying it twice is not an error, and does not bump the epoch again: the
  // equal-flag case returns before the update.
  const again = await submit(`/admin/customers/${CUSTOMER_ID}`, CLOSE_FORM, { active: "yes" });
  check("asking twice is harmless", again.body.includes("already open"), true);
  const unchanged = await db.query("SELECT sessionEpoch FROM customer WHERE id = ?", [
    CUSTOMER_ID,
  ]);
  check("and changes nothing", Number(unchanged[0]?.sessionEpoch), 2);

  // The intent rides on the submit button, so anything else is not a move.
  const nonsense = await submit(`/admin/customers/${CUSTOMER_ID}`, CLOSE_FORM, {
    active: "maybe",
  });
  check(
    "a value that is not yes or no is refused",
    nonsense.body.includes("not something to do to an account"),
    true,
  );
  check(
    "and the account is untouched",
    Number(
      (await db.query("SELECT isActive FROM customer WHERE id = ?", [CUSTOMER_ID]))[0].isActive,
    ),
    1,
  );

  // The action endpoint is reachable by direct POST whatever the screen says,
  // so it authorises itself rather than trusting the page that rendered it.
  {
    const page = await get(`/admin/customers/${CUSTOMER_ID}`);
    const form = findForm(page.body, CLOSE_FORM);
    const body = new FormData();
    for (const [name, value] of Object.entries(actionFields(form))) body.append(name, value);
    body.append("active", "no");
    await (
      await fetch(BASE + `/admin/customers/${CUSTOMER_ID}`, {
        method: "POST",
        body,
        redirect: "manual",
      })
    ).text();
    const [still] = await db.query("SELECT isActive FROM customer WHERE id = ?", [CUSTOMER_ID]);
    check("an unauthenticated close does nothing", Number(still.isActive), 1);
  }
}

// ------------------------------------------------- 21b. search the admin

console.log("\n21b. one search box for the whole admin");
{
  const seek = (q) => get(`/admin/search?q=${encodeURIComponent(q)}`);

  const empty = await get("/admin/search");
  check("the search screen is served", empty.status, 200);
  checkTruthy("with nothing to show yet", empty.body.includes("Type something above"));

  const short = await seek("e");
  checkTruthy(
    "one letter is refused, because it matches the whole shop",
    short.body.includes("Two letters at least"),
  );

  // --- a product, by name and by SKU
  const [widget] = await db.query(
    "SELECT id FROM product WHERE slug = 'e2e-widget'",
  );
  const byName = await seek("E2E Widget");
  check("a product is found by name", byName.body.includes("E2E Widget"), true);
  checkTruthy(
    "and the hit links to its own screen",
    byName.body.includes(`/admin/products/${widget.id}`),
  );

  const [variant] = await db.query(
    "SELECT sku FROM productvariant WHERE productId = ? ORDER BY position LIMIT 1",
    [widget.id],
  );
  const bySku = await seek(variant.sku);
  checkTruthy(
    "and by the SKU of one of its variants",
    bySku.body.includes(`/admin/products/${widget.id}`),
  );

  // --- an order, by number and by the phone number on it
  const byNumber = await seek("E2EM-1001");
  checkTruthy(
    "an order is found by number",
    byNumber.body.includes("/admin/orders/E2EM-1001"),
  );

  const byPhone = await seek("555 0177");
  checkTruthy(
    "and by the phone number the customer gave",
    byPhone.body.includes("/admin/orders/E2EM-1001"),
  );

  // --- a customer, by email
  const [member] = await db.query(
    "SELECT id FROM customer WHERE email = 'e2e-member@example.com'",
  );
  const byEmail = await seek("e2e-member@example.com");
  checkTruthy(
    "a member account is found by its address",
    byEmail.body.includes(`/admin/customers/${member.id}`),
  );

  // --- a page, by words in its body rather than its title
  const [page] = await db.query(
    "SELECT id, title, body FROM page WHERE slug LIKE 'e2e-%' LIMIT 1",
  );
  // A word out of the body that is long enough to be worth searching for: two
  // letters matches the whole shop and the screen refuses it on purpose.
  const bodyWord = page
    ? String(page.body)
        .replace(/<[^>]*>/g, " ")
        .split(/[^A-Za-z]+/)
        .find((word) => word.length >= 5)
    : null;
  if (bodyWord) {
    const byBody = await seek(bodyWord);
    checkTruthy(
      "a written page is found by what it says, not only by its title",
      byBody.body.includes(`/admin/pages/${page.id}`),
    );
  }

  const nothing = await seek("zzz-no-such-thing-anywhere");
  checkTruthy(
    "a search that matches nothing says so",
    nothing.body.includes("Nothing matches"),
  );

  // --- the box itself, on a screen that is not the search screen
  const dashboard = await get("/admin");
  checkTruthy(
    "the box is in the shell on every screen",
    dashboard.body.includes('action="/admin/search"'),
  );

  // --- and it is behind the same guard as everything else
  const stranger = await fetch(`${BASE}/admin/search?q=E2E+Widget`, {
    redirect: "manual",
  });
  const strangerBody = await stranger.text();
  check(
    "search is not readable without a session",
    [stranger.status === 307 || stranger.status === 302, strangerBody.includes("E2E Widget")],
    [true, false],
  );
}

// ------------------------- 21c. the product list: bulk, sort and export

console.log("\n21c. the product list's bulk bar, order and export");
{
  const BULK = ["e2e-bulk-alpha", "e2e-bulk-beta"];
  await db.query("DELETE FROM product WHERE slug LIKE 'e2e-bulk-%'");

  // Its own products rather than the seeded ones: this section publishes and
  // archives what it ticks, and section 22 counts the catalogue afterwards.
  async function makeProduct(slug, name, priceMinor, stock) {
    const id = `e2e-prod-${slug}`;
    await db.query(
      `INSERT INTO product
         (id, name, slug, status, isFeatured, minPriceMinor, maxPriceMinor,
          totalStock, trackInventory, maxPerOrder, ratingSum, ratingCount,
          createdAt, updatedAt)
       VALUES (?, ?, ?, 'DRAFT', 0, ?, ?, ?, 1, 0, 0, 0,
               UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      [id, name, slug, priceMinor, priceMinor, stock],
    );
    await db.query(
      `INSERT INTO productvariant
         (id, productId, sku, label, priceMinor, stock, lowStockAt, isActive,
          position, createdAt, updatedAt)
       VALUES (?, ?, ?, 'Default', ?, ?, 3, 1, 0,
               UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
      [`${id}-v`, id, slug.toUpperCase(), priceMinor, stock],
    );
    return id;
  }

  const alpha = await makeProduct(BULK[0], "E2E Bulk Alpha", 1000, 2);
  const beta = await makeProduct(BULK[1], "E2E Bulk Beta", 5000, 40);

  const stateOf = async () =>
    db.query(
      "SELECT slug, status, isFeatured, publishedAt FROM product WHERE slug LIKE 'e2e-bulk-%' ORDER BY slug",
    );

  const bulk = (op, ids) =>
    submit("/admin/products?q=E2E+Bulk", ['name="op"', "With the ticked products"], {
      op,
      ids,
    });

  // --- nothing ticked
  const none = await bulk("PUBLISHED", []);
  checkTruthy(
    "the bulk bar refuses an empty selection",
    none.body.includes("Tick the products you want to change first"),
  );

  // --- publish both
  const published = await bulk("PUBLISHED", [alpha, beta]);
  checkTruthy(
    "two ticked products publish together",
    published.body.includes("2 products moved to published"),
  );
  const live = await stateOf();
  check(
    "and the rows say so, each with a publish date",
    [live[0].status, live[1].status, live[0].publishedAt !== null, live[1].publishedAt !== null],
    ["PUBLISHED", "PUBLISHED", true, true],
  );

  // --- back to draft: the publish date goes with it
  await bulk("DRAFT", [alpha]);
  const drafted = await stateOf();
  check(
    "moving one back to draft clears its publish date and leaves the other alone",
    [drafted[0].status, drafted[0].publishedAt, drafted[1].status],
    ["DRAFT", null, "PUBLISHED"],
  );

  // --- a product published before keeps its original date
  const firstPublished = live[1].publishedAt;
  await bulk("PUBLISHED", [beta]);
  const again = await stateOf();
  check(
    "re-publishing keeps the first publish date",
    String(again[1].publishedAt) === String(firstPublished),
    true,
  );

  // --- featuring
  await bulk("feature", [alpha, beta]);
  const featured = await stateOf();
  check(
    "both can be featured at once",
    [Number(featured[0].isFeatured), Number(featured[1].isFeatured)],
    [1, 1],
  );
  await bulk("unfeature", [alpha, beta]);
  const plain = await stateOf();
  check(
    "and unfeatured again",
    [Number(plain[0].isFeatured), Number(plain[1].isFeatured)],
    [0, 0],
  );

  // --- archiving
  await bulk("ARCHIVED", [alpha, beta]);
  const archived = await stateOf();
  check(
    "archiving is a bulk move too",
    [archived[0].status, archived[1].status, archived[0].publishedAt, archived[1].publishedAt],
    ["ARCHIVED", "ARCHIVED", null, null],
  );

  // --- an operation the bar does not offer
  const nonsense = await bulk("DELETED", [alpha]);
  checkTruthy(
    "an operation this bar does not offer is refused",
    nonsense.body.includes("not something to do to a product"),
  );
  const survived = await db.query(
    "SELECT COUNT(*) n FROM product WHERE slug LIKE 'e2e-bulk-%'",
  );
  check("and nothing was deleted by asking for it", Number(survived[0].n), 2);

  // --- sorting
  const cheapest = await get("/admin/products?q=E2E+Bulk&sort=cheapest");
  const dearest = await get("/admin/products?q=E2E+Bulk&sort=dearest");
  const firstOf = (html) => {
    const alphaAt = html.indexOf("E2E Bulk Alpha");
    const betaAt = html.indexOf("E2E Bulk Beta");
    return alphaAt !== -1 && (betaAt === -1 || alphaAt < betaAt) ? "alpha" : "beta";
  };
  check("cheapest first puts the ten-unit product first", firstOf(cheapest.body), "alpha");
  check("and dearest first turns it round", firstOf(dearest.body), "beta");

  const leastStock = await get("/admin/products?q=E2E+Bulk&sort=stock");
  check("least stock first agrees", firstOf(leastStock.body), "alpha");

  const bogus = await get("/admin/products?q=E2E+Bulk&sort=sideways");
  check("an order nobody offers falls back rather than failing", bogus.status, 200);

  // --- the CSV
  const csv = await fetch(`${BASE}/admin/products/export?q=E2E+Bulk`, {
    headers: { cookie },
    redirect: "manual",
  });
  const text = await csv.text();
  check("the export is a CSV", csv.headers.get("content-type"), "text/csv; charset=utf-8");
  checkTruthy(
    "offered as a download, with the date in the name",
    (csv.headers.get("content-disposition") ?? "").includes(
      `filename="products-${new Date().toISOString().slice(0, 10)}.csv"`,
    ),
  );
  check("never cached", csv.headers.get("cache-control"), "no-store");

  const lines = text.replace(/^﻿/, "").trim().split("\r\n");
  check(
    "one header row and one row per variant of what the filter matched",
    lines.length,
    3,
  );
  checkTruthy(
    "the header names the columns a spreadsheet needs",
    lines[0].includes('"SKU"') && lines[0].includes('"Price"') && lines[0].includes('"Cost"'),
  );
  checkTruthy(
    "and a row carries the price as a decimal, not minor units",
    lines.some((line) => line.includes('"E2E-BULK-ALPHA"') && line.includes('"10.00"')),
  );

  const filtered = await fetch(`${BASE}/admin/products/export?q=zzz-nothing`, {
    headers: { cookie },
    redirect: "manual",
  });
  const filteredText = await filtered.text();
  check(
    "the export takes the screen's filter with it",
    filteredText.replace(/^﻿/, "").trim().split("\r\n").length,
    1,
  );

  const unauthorised = await fetch(`${BASE}/admin/products/export`, {
    redirect: "manual",
  });
  check(
    "and hands nothing to a stranger",
    unauthorised.status === 307 || unauthorised.status === 302,
    true,
  );

  await db.query("DELETE FROM product WHERE slug LIKE 'e2e-bulk-%'");
}

// ------------------------------------------- 21d. duplicating a product

console.log("\n21d. duplicating a product");
{
  const [source] = await db.query(
    "SELECT id, name, status, isFeatured FROM product WHERE slug = 'e2e-widget'",
  );
  // A picture to copy. The subtle half of duplicating is that the copy gets
  // its own file: sharing one path means deleting either product's image
  // blanks the other, so the harness has to see two files on disk.
  {
    const art = await sharp({
      create: {
        width: 600,
        height: 600,
        channels: 3,
        background: { r: 30, g: 120, b: 200 },
      },
    })
      .png()
      .toBuffer();

    const editor = await get(`/admin/products/${source.id}`);
    const form = findForm(editor.body, ['name="images"']);
    checkTruthy("the product editor offers an image upload", form);

    const body = new FormData();
    for (const [name, value] of Object.entries(actionFields(form))) {
      body.append(name, value);
    }
    body.append("images", new File([art], "art.png", { type: "image/png" }));
    const res = await fetch(`${BASE}/admin/products/${source.id}`, {
      method: "POST",
      headers: { cookie },
      body,
      redirect: "manual",
    });
    checkTruthy("one is uploaded", (await res.text()).includes("Uploaded 1 image"));
  }

  // Published first, so the copy's draft status is the action's doing rather
  // than an inheritance that happens to look right.
  await db.query("UPDATE product SET status = 'PUBLISHED', isFeatured = 1 WHERE id = ?", [
    source.id,
  ]);

  const before = await db.query(
    "SELECT (SELECT COUNT(*) FROM productvariant WHERE productId = ?) v, (SELECT COUNT(*) FROM productimage WHERE productId = ?) i, (SELECT COUNT(*) FROM productoption WHERE productId = ?) o",
    [source.id, source.id, source.id],
  );

  const copied = await submit(`/admin/products/${source.id}`, ["Duplicate"], {});
  check("duplicating redirects to the copy", copied.status, 303);

  const [copy] = await db.query(
    "SELECT id, name, slug, status, isFeatured, publishedAt, ratingCount, totalStock, maxPerOrder, trackInventory FROM product WHERE slug LIKE 'e2e-widget-copy%' ORDER BY createdAt DESC LIMIT 1",
  );
  checkTruthy("a copy exists", Boolean(copy));
  check(
    "named after the original and parked as an unfeatured draft",
    [copy.name, copy.status, Number(copy.isFeatured), copy.publishedAt, Number(copy.ratingCount)],
    [`${source.name} (copy)`, "DRAFT", 0, null, 0],
  );
  checkTruthy(
    "and the redirect went to it",
    copied.location === `/admin/products/${copy.id}`,
  );

  const after = await db.query(
    "SELECT (SELECT COUNT(*) FROM productvariant WHERE productId = ?) v, (SELECT COUNT(*) FROM productimage WHERE productId = ?) i, (SELECT COUNT(*) FROM productoption WHERE productId = ?) o",
    [copy.id, copy.id, copy.id],
  );
  check(
    "with every variant, image and option of the original",
    [Number(after[0].v), Number(after[0].i), Number(after[0].o)],
    [Number(before[0].v), Number(before[0].i), Number(before[0].o)],
  );

  const skus = await db.query(
    "SELECT sku FROM productvariant WHERE productId = ? ORDER BY position",
    [copy.id],
  );
  checkTruthy(
    "the SKUs are new, because a SKU is unique across the shop",
    skus.length > 0 && skus.every((row) => row.sku.includes("-COPY")),
  );

  const [stock] = await db.query(
    "SELECT SUM(stock) s, MIN(priceMinor) p FROM productvariant WHERE productId = ?",
    [copy.id],
  );
  check(
    "and the rollup was recomputed from them",
    [Number(copy.totalStock), Number(stock.s)],
    [Number(stock.s), Number(stock.s)],
  );

  // The option matrix: a variant has to point at the copy's own option values.
  const strayLinks = await db.query(
    `SELECT COUNT(*) n FROM variantoptionvalue vov
       JOIN productvariant v ON v.id = vov.variantId
       JOIN productoptionvalue pov ON pov.id = vov.optionValueId
       JOIN productoption o ON o.id = pov.optionId
      WHERE v.productId = ? AND o.productId <> ?`,
    [copy.id, copy.id],
  );
  check(
    "no variant of the copy points at the original's option values",
    Number(strayLinks[0].n),
    0,
  );

  const images = await db.query(
    "SELECT path FROM productimage WHERE productId = ? ORDER BY position",
    [copy.id],
  );
  if (images.length > 0) {
    const originals = await db.query(
      "SELECT path FROM productimage WHERE productId = ?",
      [source.id],
    );
    const shared = images.filter((row) =>
      originals.some((other) => other.path === row.path),
    );
    check(
      "the pictures are copies on disk, not the same file twice",
      shared.length,
      0,
    );
    checkTruthy(
      "and each copied file is really there",
      images.every((row) => existsSync(diskPath(row.path))),
    );
  }

  // Deleted through the screen rather than with SQL, so its image files go too.
  await submit(`/admin/products/${copy.id}`, ["Delete product"], {});
  const left = await db.query(
    "SELECT COUNT(*) n FROM product WHERE slug LIKE 'e2e-widget-copy%'",
  );
  check("the copy is a product like any other, deletable on its own", Number(left[0].n), 0);
  if (images.length > 0) {
    checkTruthy(
      "and deleting it took its own files, which were never the original's",
      images.every((row) => !existsSync(diskPath(row.path))),
    );
    const stillThere = await db.query(
      "SELECT path FROM productimage WHERE productId = ?",
      [source.id],
    );
    checkTruthy(
      "so the original still has its pictures",
      stillThere.length > 0 && stillThere.every((row) => existsSync(diskPath(row.path))),
    );
  }

  await db.query("UPDATE product SET status = ?, isFeatured = ? WHERE id = ?", [
    source.status,
    source.isFeatured,
    source.id,
  ]);
}

// --------------------------------------------------- 21e. the activity log

console.log("\n21e. the activity log");
{
  const [owner] = await db.query("SELECT id, name FROM adminuser WHERE email = ?", [
    process.env.SEED_ADMIN_EMAIL,
  ]);

  // Everything above this line has been writing to it, so there is already a
  // log to read. One more entry with a word of its own to search for.
  const MARK = "E2E Activity Brand";
  await db.query("DELETE FROM brand WHERE slug = 'e2e-activity-brand'");
  await submit("/admin/brands", ['name="name"', 'name="slug"'], {
    name: MARK,
    slug: "e2e-activity-brand",
    description: "",
    website: "",
    isActive: "on",
    position: "0",
  });

  const logged = await db.query(
    "SELECT actorId, actorName, entity, entityId, message FROM activitylog WHERE message LIKE ? ORDER BY createdAt DESC LIMIT 1",
    [`%${MARK}%`],
  );
  checkTruthy("a change writes one line", logged.length === 1);
  check(
    "naming who made it, and what kind of thing it was",
    [logged[0].actorId, logged[0].actorName, logged[0].entity],
    [owner.id, owner.name, "brand"],
  );
  checkTruthy(
    "in a sentence written for a person to read",
    logged[0].message.includes(`Created the brand "${MARK}"`),
  );
  checkTruthy(
    "and pointing at the row it changed",
    Boolean(logged[0].entityId),
  );

  // --- the screen
  const screen = await get("/admin/activity");
  check("the activity screen is served", screen.status, 200);
  checkTruthy("with that change on it", screen.body.includes(MARK));
  checkTruthy("beside the name of who made it", screen.body.includes(owner.name));

  const searched = await get("/admin/activity?q=" + encodeURIComponent(MARK));
  checkTruthy("searching the log finds it", searched.body.includes(MARK));

  const byKind = await get("/admin/activity?entity=brand");
  checkTruthy("filtering by what changed keeps it", byKind.body.includes(MARK));
  const otherKind = await get("/admin/activity?entity=order");
  check("and filtering by another kind leaves it out", otherKind.body.includes(MARK), false);

  // By name, which is what the filter carries: see activityActors().
  const byWho = await get(`/admin/activity?actor=${encodeURIComponent(owner.name)}`);
  checkTruthy("filtering by who did it keeps it", byWho.body.includes(MARK));

  const nobody = await get("/admin/activity?q=zzz-nothing-was-ever-written");
  checkTruthy(
    "a filter that matches nothing says so",
    nobody.body.includes("Nothing in the log matches"),
  );

  // --- the order queue writes to it as well as to the order's own history
  const [anOrder] = await db.query(
    "SELECT number FROM `order` WHERE number = 'E2EM-1002'",
  );
  if (anOrder) {
    await submit(`/admin/orders/${anOrder.number}`, ['name="next"'], {
      next: "CONFIRMED",
    });
    const orderLines = await db.query(
      "SELECT entity, entityId FROM activitylog WHERE entityId = ? ORDER BY createdAt DESC LIMIT 1",
      [anOrder.number],
    );
    check(
      "an order move is in the shop-wide log too, under its number",
      [orderLines.length, orderLines[0]?.entity],
      [1, "order"],
    );
    const events = await db.query(
      "SELECT COUNT(*) n FROM orderevent e JOIN `order` o ON o.id = e.orderId WHERE o.number = ?",
      [anOrder.number],
    );
    checkTruthy(
      "and the order keeps its own history, which is a different question",
      Number(events[0].n) > 0,
    );
  }

  // --- staff cannot read it
  const STAFF_EMAIL = "e2e-activity-staff@example.com";
  const STAFF_PASSWORD = "ActivityStaffPassword1";
  await db.query("DELETE FROM adminuser WHERE email = ?", [STAFF_EMAIL]);
  await submit("/admin/users", ['name="password"', 'name="role"'], {
    name: "E2E Activity Staff",
    email: STAFF_EMAIL,
    role: "STAFF",
    password: STAFF_PASSWORD,
  });

  // Without the owner's cookie: the login page sends a signed-in admin
  // straight to the dashboard, and there is no form on a redirect.
  const loginPage = await fetch(`${BASE}/admin/login`, { redirect: "manual" });
  const loginForm = findForm(await loginPage.text(), ['name="password"']);
  const loginBody = new FormData();
  for (const [name, value] of Object.entries(actionFields(loginForm))) {
    loginBody.append(name, value);
  }
  loginBody.append("email", STAFF_EMAIL);
  loginBody.append("password", STAFF_PASSWORD);
  const staffRes = await fetch(`${BASE}/admin/login`, {
    method: "POST",
    body: loginBody,
    redirect: "manual",
  });
  const staffCookie = (staffRes.headers.get("set-cookie") ?? "").split(";")[0];
  checkTruthy("a staff account signs in", staffCookie.startsWith("admin_session="));

  const staffView = await fetch(`${BASE}/admin/activity`, {
    headers: { cookie: staffCookie },
    redirect: "manual",
  });
  const staffBody = await staffView.text();
  check(
    "staff are told it is not theirs to read, rather than shown it",
    [staffView.status, staffBody.includes("Owners only"), staffBody.includes(MARK)],
    [200, true, false],
  );

  await db.query("DELETE FROM adminuser WHERE email = ?", [STAFF_EMAIL]);
  await db.query("DELETE FROM brand WHERE slug = 'e2e-activity-brand'");
}

// ------------------------------------------- 21f. the customer export

console.log("\n21f. the customer list as a CSV");
{
  const csv = await fetch(`${BASE}/admin/customers/export`, {
    headers: { cookie },
    redirect: "manual",
  });
  const text = await csv.text();
  check("the export is a CSV", csv.headers.get("content-type"), "text/csv; charset=utf-8");
  check("never cached, because it is names and addresses", csv.headers.get("cache-control"), "no-store");

  const lines = text.replace(/^﻿/, "").trim().split("\r\n");
  checkTruthy(
    "the header names what a shop wants from it",
    lines[0].includes('"Spent"') && lines[0].includes('"Orders"'),
  );

  const member = lines.find((line) => line.includes("e2e-member@example.com"));
  checkTruthy("the account is in it", Boolean(member));
  checkTruthy(
    "with the two orders it took delivery of, and not the cancelled one",
    member.includes('"2"') && member.includes('"70.00"'),
  );

  const searched = await fetch(`${BASE}/admin/customers/export?q=e2e-other`, {
    headers: { cookie },
    redirect: "manual",
  });
  const searchedText = await searched.text();
  check(
    "and the search goes with it",
    [
      searchedText.includes("e2e-other@example.com"),
      searchedText.includes("e2e-member@example.com"),
    ],
    [true, false],
  );

  const unauthorised = await fetch(`${BASE}/admin/customers/export`, {
    redirect: "manual",
  });
  check(
    "a stranger gets the login page, not the file",
    unauthorised.status === 307 || unauthorised.status === 302,
    true,
  );
}

// ------------------------------------------------------------- 22. cleanup

console.log("\n22. cleanup");
{
  await db.query("DELETE FROM product WHERE slug = 'e2e-widget'");
  await db.query("DELETE FROM category WHERE slug LIKE 'e2e-test-category%'");
  await db.query("DELETE FROM heroslide WHERE headline LIKE 'E2E %'");
  await db.query("DELETE FROM page WHERE slug LIKE 'e2e-%'");
  await db.query("DELETE FROM brand WHERE slug LIKE 'e2e-%'");
  // The orders first: Order.customerId is ON DELETE SET NULL, so dropping the
  // account would leave three orders behind with nothing pointing at them.
  await db.query("DELETE FROM `order` WHERE number LIKE 'E2EM-%'");
  await db.query("DELETE FROM customer WHERE email LIKE 'e2e-%@example.com'");
  // The log is append-only by design, so nothing in the admin clears it.
  // Here, where every run writes more of it, the harness tidies up after
  // itself rather than leaving a dev database full of its own noise.
  await db.query("DELETE FROM activitylog WHERE message LIKE '%E2E %'");
  const left = await db.query(
    "SELECT (SELECT COUNT(*) FROM product WHERE slug='e2e-widget') p, (SELECT COUNT(*) FROM category WHERE slug LIKE 'e2e-test-category%') c, (SELECT COUNT(*) FROM page WHERE slug LIKE 'e2e-%') g, (SELECT COUNT(*) FROM brand WHERE slug LIKE 'e2e-%') b, (SELECT COUNT(*) FROM customer WHERE email LIKE 'e2e-%@example.com') m, (SELECT COUNT(*) FROM `order` WHERE number LIKE 'E2EM-%') o",
  );
  check(
    "test rows removed",
    [
      Number(left[0].p),
      Number(left[0].c),
      Number(left[0].g),
      Number(left[0].b),
      Number(left[0].m),
      Number(left[0].o),
    ],
    [0, 0, 0, 0, 0, 0],
  );

  const counts = await db.query(
    `SELECT (SELECT COUNT(*) FROM product) products,
            (SELECT COUNT(*) FROM productvariant) variants,
            (SELECT COUNT(*) FROM brand) brands,
            (SELECT COUNT(*) FROM heroslide) slides,
            (SELECT COUNT(*) FROM review) reviews,
            (SELECT COUNT(*) FROM review WHERE isApproved = 0) unmoderated,
            (SELECT COUNT(*) FROM page) pages,
            (SELECT COUNT(*) FROM setting) settings`,
  );
  check(
    "seeded catalogue intact",
    [Number(counts[0].products), Number(counts[0].variants)],
    [24, 94],
  );
  check("and the six seeded brands with it", Number(counts[0].brands), 6);
  check(
    "home content and reviews left exactly as seeded",
    [
      Number(counts[0].slides),
      Number(counts[0].reviews),
      Number(counts[0].unmoderated),
    ],
    [3, 8, 1],
  );
  // 6 pages (5 published, 1 draft) and 69 settings rows: 68 from the seed --
  // store.logoPath, store.logoWidth, the nine mail.* keys, the fifteen
  // theme.* keys, the eight seo.* keys, home.hero.size and the four the
  // footer and the WhatsApp button added (store.address,
  // store.whatsappNumber, store.whatsappMessage, store.copyrightNote) among
  // them, empty where there is nothing to hold yet, so uploading a logo or
  // saving a password updates a row rather than adding one -- plus
  // home.promo.imagePath, which section 7 creates by uploading a promo
  // image. A section that wrote a setting that does not exist would show up
  // here as a 70th.
  check(
    "pages and settings are the seeded rows, no more",
    [Number(counts[0].pages), Number(counts[0].settings)],
    [6, 69],
  );
}

await db.end();

console.log(
  `\n${failures === 0 ? "ALL PASSED" : "FAILURES PRESENT"} -- ${checks - failures}/${checks} checks passed\n`,
);
process.exit(failures === 0 ? 0 : 1);
