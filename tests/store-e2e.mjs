/**
 * Exercises the storefront as a visitor with JavaScript disabled: plain GETs,
 * plain form markup, and the real rendered HTML checked against MySQL.
 *
 * Needs a server on localhost:3000 (or PROBE_BASE).
 *   npm run dev            (in another terminal)
 *   npm run test:store
 */
import "dotenv/config";
import mariadb from "mariadb";

const BASE = process.env.PROBE_BASE ?? "http://localhost:3000";

/**
 * Checkout, once the "guest or account?" question has been answered.
 *
 * A signed-out shopper is asked before they are given the delivery form, and
 * the answer lives in the URL. Every guest request here uses this rather than
 * "/checkout" -- including the POSTs, because the rendered form carries
 * `action=""`, which a browser reads as "this URL, query string and all". A
 * guest whose details fail validation therefore gets the form back, not the
 * question again, and the harness has to post the same way to prove it.
 *
 * The four places still asking for a bare "/checkout" are deliberate: the
 * empty-cart panel comes before the question, and a signed-in member must
 * never see it at all.
 */
const GUEST_CHECKOUT = "/checkout?as=guest";

let failures = 0;
let checks = 0;

const db = await mariadb.createConnection({
  host: process.env.DATABASE_HOST,
  user: process.env.DATABASE_USER,
  password: process.env.DATABASE_PASSWORD,
  database: process.env.DATABASE_NAME,
  allowPublicKeyRetrieval: true,
});

/**
 * When this run started, by the database's clock, in UTC like every other
 * timestamp here. Browsing the shop creates a guest cart whether or not the
 * step that caused it tracked the token, so the final cleanup needs a line to
 * sweep behind: every empty cart this run created.
 */
const [{ t: RUN_STARTED }] = await db.query("SELECT UTC_TIMESTAMP(3) t");

function check(label, actual, expected) {
  checks += 1;
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures += 1;
  console.log(
    `${ok ? "  ok  " : "  FAIL"} ${label}` +
      (ok
        ? ""
        : `\n         expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`),
  );
}

/**
 * React separates adjacent text and expression nodes with `<!-- -->` in server
 * HTML, so "Page {n} of {m}" arrives as "Page <!-- -->2<!-- --> of <!-- -->2".
 * Stripping those comments lets a check assert on the text a visitor reads.
 */
function normalize(html) {
  return html.replace(/<!--[\s\S]*?-->/g, "");
}

/** React escapes text, so "don't" ships as "don&#x27;t". */
function decodeEntities(html) {
  return html
    .replace(/&#x27;|&#39;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&mdash;/g, "—")
    .replace(/&rarr;/g, "→")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * A page's text with the tags taken out, for assertions about what a visitor
 * reads rather than how React happened to split it into elements. A number
 * styled differently from the words around it -- "of <span>22</span>" -- is
 * still "of 22" on the screen, and a check about the sentence should not
 * fail because the sentence got a colour.
 */
function visibleText(html) {
  return html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ");
}

/**
 * A product's main category id -- position 0 -- as the admin form posts it.
 *
 * A product sits in many categories now, so there is no column to read. The
 * form's "Main category" select is the one that round-trips through these
 * tests, and it is this.
 */
async function mainCategoryId(productId) {
  const rows = await db.query(
    "SELECT categoryId FROM productcategory WHERE productId = ? ORDER BY position LIMIT 1",
    [productId],
  );
  return rows[0]?.categoryId ?? "";
}

async function get(path) {
  const res = await fetch(BASE + path, { redirect: "manual" });
  const raw = await res.text();
  const body = normalize(raw);
  return { status: res.status, body, raw, text: decodeEntities(body) };
}

/**
 * What a missing URL must do, and why the status is not asserted as 404.
 *
 * Under Partial Prerendering the prerendered layout shell is flushed before
 * the page component runs, which commits a 200 before notFound() is reached.
 * So in `next start` these URLs are soft 404s: 200, plus the `noindex` tag
 * Next injects, plus the not-found UI. Under `next dev`, where nothing is
 * prerendered, the same URLs answer a real 404 -- so the status is accepted
 * either way and the parts that actually protect the site are what get
 * asserted.
 *
 * The `noindex` tag is the load-bearing one: it is what keeps a draft or
 * deleted product out of search results. If it ever disappears, this fails.
 */
async function checkNotFound(label, path) {
  const res = await get(path);
  check(
    `${label}: noindexed`,
    /name="robots"[^>]*content="[^"]*noindex/.test(res.raw),
    true,
  );
  check(`${label}: renders not-found UI`, res.body.includes("Not found"), true);
  check(`${label}: status is 404 (dev) or 200 (prerendered shell)`, [200, 404].includes(res.status), true);
  check(`${label}: does not leak the real content`, res.body.includes("Add to cart"), false);
}

/** Product links in document order, deduplicated. */
function productSlugs(html) {
  const found = [];
  for (const match of html.matchAll(/href="\/products\/([a-z0-9-]+)(?:\?[^"]*)?"/g)) {
    if (!found.includes(match[1])) found.push(match[1]);
  }
  return found;
}

/** Attribute values arrive HTML-escaped; Server Action payloads need decoding. */
function decodeAttr(value) {
  return value.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}

/**
 * Finds a form by markers inside it, never by where it sits in the document.
 * The streamed HTML does not deliver a row's markup and that row's forms in
 * the same order, so "the first form after this text" picks the wrong row.
 */
function findForm(html, markers) {
  return (html.match(/<form[\s\S]*?<\/form>/g) ?? []).find((form) =>
    markers.every((marker) => form.includes(marker)),
  );
}

/**
 * Every named input a browser would send: the Server Action's own `$ACTION_*`
 * fields, the hidden ids the form carries, and the visible defaults. Values
 * passed to submit() override these, which is what typing in a field amounts
 * to.
 */
function formFields(form) {
  const out = {};
  for (const input of form.match(/<input[^>]*>/g) ?? []) {
    const name = input.match(/name="([^"]*)"/)?.[1];
    if (!name) continue;
    out[name] = decodeAttr(input.match(/value="([^"]*)"/)?.[1] ?? "");
  }
  return out;
}

/**
 * One visitor: a cookie jar plus GET/POST that keep it up to date.
 *
 * `forwardedFor` sets x-forwarded-for, which is how the server buckets its
 * rate limits. Giving each test its own address keeps one test's refusals from
 * eating another's allowance, and keeps a second run inside the same
 * ten-minute window from inheriting the first run's counters.
 */
function visitor({ forwardedFor } = {}) {
  const jar = new Map();
  const header = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  const extra = forwardedFor ? { "x-forwarded-for": forwardedFor } : {};

  function absorb(res) {
    for (const raw of res.headers.getSetCookie?.() ?? []) {
      const [pair] = raw.split(";");
      const eq = pair.indexOf("=");
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      // `name=` with Max-Age=0 is how a cookie is cleared. A browser forgets
      // it rather than sending an empty one back, and a jar that kept it
      // would let a signed-out visitor look signed in to the Proxy.
      if (value === "") jar.delete(name);
      else jar.set(name, value);
    }
  }

  return {
    cookie: (name) => jar.get(name),
    forge: (name, value) => jar.set(name, value),
    drop: (name) => jar.delete(name),
    async get(path) {
      const res = await fetch(BASE + path, {
        headers: { ...(jar.size ? { cookie: header() } : {}), ...extra },
        redirect: "manual",
      });
      absorb(res);
      const raw = await res.text();
      const body = normalize(raw);
      return {
        status: res.status,
        // A GET can redirect too: the Proxy bounces a signed-out visitor away
        // from /account before any page runs.
        location: res.headers.get("location"),
        raw,
        body,
        text: decodeEntities(body),
      };
    },
    /** Replays a rendered form, exactly as a browser with no JavaScript would. */
    async submit(path, form, fields = {}) {
      const body = new FormData();
      for (const [k, v] of Object.entries({ ...formFields(form), ...fields })) {
        body.append(k, String(v));
      }
      const res = await fetch(BASE + path, {
        method: "POST",
        headers: {
          ...(jar.size ? { cookie: header() } : {}),
          ...extra,
          origin: BASE,
        },
        body,
        redirect: "manual",
      });
      absorb(res);
      const raw = await res.text();
      const page = normalize(raw);
      return {
        status: res.status,
        location: res.headers.get("location"),
        raw,
        body: page,
        text: decodeEntities(page),
      };
    },
  };
}

/** Signs in to the admin and returns a visitor carrying the session cookie. */
async function adminVisitor() {
  const admin = visitor();
  const page = await admin.get("/admin/login");
  const form = findForm(page.body, ['name="password"']);
  await admin.submit("/admin/login", form, {
    email: process.env.SEED_ADMIN_EMAIL,
    password: process.env.SEED_ADMIN_PASSWORD,
  });
  return admin;
}

/**
 * Re-computes a product's denormalised rollup the way syncProductRollup() does.
 *
 * A test that restores stock with plain SQL leaves `Product.totalStock` behind,
 * and the listings read that column instead of aggregating -- so the drift
 * outlives the run, and the next test to assert on a rollup fails for a reason
 * that has nothing to do with it. (It did: the admin harness's cancellation
 * check, two sections and one harness later.)
 */
async function resyncRollupFor(variantId) {
  await db.query(
    `UPDATE product p
        SET p.totalStock = (
              SELECT COALESCE(SUM(v2.stock), 0) FROM productvariant v2
               WHERE v2.productId = p.id AND v2.isActive = 1)
      WHERE p.id = (SELECT v.productId FROM productvariant v WHERE v.id = ?)`,
    [variantId],
  );
}

function jsonLd(html) {
  const match = html.match(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
  );
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

const [{ n: publishedCount }] = await db.query(
  "SELECT COUNT(*) n FROM product WHERE status = 'PUBLISHED'",
);
const published = Number(publishedCount);

// ----------------------------------------------------------------- 1. home
console.log("\n1. home page");
{
  const page = await get("/");
  check("home renders", page.status, 200);

  const [{ value: storeName }] = await db.query(
    "SELECT value FROM setting WHERE `key` = 'store.name'",
  );
  check(
    "store name from settings, not hardcoded",
    page.body.includes(JSON.parse(storeName)),
    true,
  );
  check("no scaffold text left behind", page.body.includes("Create Next App"), false);

  const featured = await db.query(
    "SELECT slug FROM product WHERE status = 'PUBLISHED' AND isFeatured = 1",
  );
  const shown = productSlugs(page.body);
  check(
    "every featured product is linked",
    featured.every((p) => shown.includes(p.slug)),
    true,
  );

  const cats = await db.query(
    `SELECT c.slug FROM category c
     JOIN productcategory pc ON pc.categoryId = c.id
     JOIN product p ON p.id = pc.productId AND p.status = 'PUBLISHED'
     WHERE c.isActive = 1 GROUP BY c.slug`,
  );
  check(
    "categories with stock are linked",
    cats.every((c) => page.body.includes(`/category/${c.slug}`)),
    true,
  );
}

// ------------------------------------------------------------- 2. listing
console.log("\n2. product listing");
let firstSlug;
{
  const page = await get("/products");
  check("listing renders", page.status, 200);
  check(
    "total counts only published products",
    visibleText(page.body).includes(`of ${published}`),
    true,
  );

  const drafts = await db.query(
    "SELECT slug FROM product WHERE status <> 'PUBLISHED'",
  );
  check(
    "no draft product leaks into the grid",
    drafts.some((d) => page.body.includes(`/products/${d.slug}"`)),
    false,
  );

  check(
    "filters are a GET form, so they work without JS",
    /<form[^>]+method="get"[^>]+action="\/products"/.test(page.body) ||
      /<form[^>]+action="\/products"[^>]+method="get"/.test(page.body),
    true,
  );

  firstSlug = productSlugs(page.body)[0];
  check("listing links to products", Boolean(firstSlug), true);
}

// --- sorting
{
  const asc = await get("/products?sort=price-asc");
  const desc = await get("/products?sort=price-desc");

  const cheapest = productSlugs(asc.body)[0];
  const dearest = productSlugs(desc.body)[0];

  const [low] = await db.query(
    "SELECT slug, minPriceMinor FROM product WHERE status = 'PUBLISHED' ORDER BY minPriceMinor ASC, name ASC LIMIT 1",
  );
  const [high] = await db.query(
    "SELECT slug, minPriceMinor FROM product WHERE status = 'PUBLISHED' ORDER BY minPriceMinor DESC, name ASC LIMIT 1",
  );

  check("price-asc leads with the cheapest product", cheapest, low.slug);
  check("price-desc leads with the dearest product", dearest, high.slug);
}

// --- search
{
  const [target] = await db.query(
    "SELECT name, slug FROM product WHERE status = 'PUBLISHED' ORDER BY name LIMIT 1",
  );
  const page = await get(`/products?q=${encodeURIComponent(target.name)}`);
  check("search finds the product by name", productSlugs(page.body).includes(target.slug), true);
  check("search term is echoed back", page.body.includes(target.name), true);

  const empty = await get("/products?q=zzzznotathing");
  check("a search with no hits says so", empty.body.includes("Nothing matched"), true);
}

// --- in-stock filter
{
  const [soldOut] = await db.query(
    "SELECT slug FROM product WHERE status = 'PUBLISHED' AND totalStock = 0 LIMIT 1",
  );
  check("the seed has a fully sold-out product to test with", Boolean(soldOut), true);

  const all = await get("/products?sort=name");
  check(
    "sold-out product is listed by default",
    productSlugs(all.body).includes(soldOut.slug) ||
      // it may be on a later page; check the whole set
      (await (async () => {
        for (let p = 2; p <= 5; p += 1) {
          const next = await get(`/products?sort=name&page=${p}`);
          if (productSlugs(next.body).includes(soldOut.slug)) return true;
        }
        return false;
      })()),
    true,
  );

  let foundInStockOnly = false;
  for (let p = 1; p <= 5; p += 1) {
    const page = await get(`/products?in-stock=1&sort=name&page=${p}`);
    if (productSlugs(page.body).includes(soldOut.slug)) foundInStockOnly = true;
  }
  check("in-stock filter hides it", foundInStockOnly, false);
}

// --- pagination
{
  const [{ value: pageSizeRaw }] = await db.query(
    "SELECT value FROM setting WHERE `key` = 'catalog.pageSize'",
  );
  const pageSize = Number(JSON.parse(pageSizeRaw));
  const expectedPages = Math.ceil(published / pageSize);

  const one = await get("/products?sort=name");
  const two = await get("/products?sort=name&page=2");
  check("page 2 shows different products", productSlugs(one.body)[0] !== productSlugs(two.body)[0], true);
  check("page 2 is marked current", two.body.includes('aria-current="page"'), true);

  const past = await get("/products?sort=name&page=9999");
  check(
    "a page past the end clamps to the last page",
    past.body.includes(`Page ${expectedPages} of ${expectedPages}`),
    true,
  );
  check("clamped page still renders products", productSlugs(past.body).length > 0, true);
}

// ------------------------------------------------------------ 3. category
console.log("\n3. category pages");
{
  const [category] = await db.query(
    `SELECT c.slug, c.name, COUNT(p.id) n FROM category c
     JOIN productcategory pc ON pc.categoryId = c.id
     JOIN product p ON p.id = pc.productId AND p.status = 'PUBLISHED'
     WHERE c.isActive = 1 GROUP BY c.id ORDER BY n DESC LIMIT 1`,
  );
  const page = await get(`/category/${category.slug}`);
  check("category renders", page.status, 200);
  check("category name shown", page.body.includes(category.name), true);
  check("count matches the database", page.body.includes(`${Number(category.n)} product`), true);

  const inCategory = await db.query(
    `SELECT p.slug FROM product p
     JOIN productcategory pc ON pc.productId = p.id
     JOIN category c ON c.id = pc.categoryId
     WHERE c.slug = ? AND p.status = 'PUBLISHED'`,
    [category.slug],
  );
  const elsewhere = await db.query(
    // "Not in this category" is now the absence of a membership, not a
    // different value in a column: a product in three categories is still
    // elsewhere only if none of the three is this one.
    `SELECT p.slug FROM product p
     WHERE p.status = 'PUBLISHED' AND NOT EXISTS (
       SELECT 1 FROM productcategory pc
       JOIN category c ON c.id = pc.categoryId
       WHERE pc.productId = p.id AND c.slug = ?
     )`,
    [category.slug],
  );
  const shown = productSlugs(page.body);
  const own = inCategory.map((p) => p.slug);
  check("only products from this category are shown", shown.every((s) => own.includes(s)), true);
  check("and something from another category is not", elsewhere.some((p) => shown.includes(p.slug)), false);

  await checkNotFound("unknown category", "/category/not-a-real-category");
}

// ------------------------------------------------- 4. product detail page
console.log("\n4. product detail");
{
  const [product] = await db.query(
    `SELECT p.id, p.slug, p.name FROM product p
     JOIN productoption o ON o.productId = p.id
     WHERE p.status = 'PUBLISHED' AND p.totalStock > 0
     GROUP BY p.id HAVING COUNT(o.id) >= 2 LIMIT 1`,
  );
  check("found a multi-axis product to test", Boolean(product), true);

  const page = await get(`/products/${product.slug}`);
  check("PDP renders", page.status, 200);
  check("product name shown", page.body.includes(product.name), true);

  const variants = await db.query(
    "SELECT id, sku, priceMinor, stock FROM productvariant WHERE productId = ? AND isActive = 1 ORDER BY position",
    [product.id],
  );

  // The default selection must be something buyable.
  const firstInStock = variants.find((v) => v.stock > 0);
  check("defaults to an in-stock variant's SKU", page.body.includes(firstInStock.sku), true);
  check("shows in-stock availability", page.body.includes("In stock") || page.body.includes("Low stock"), true);

  const linked = variants.filter((v) => page.body.includes(`?v=${v.id}`));
  check("option values link to real variants", linked.length > 0, true);

  // Selecting a specific variant by URL must change the rendered SKU + price.
  const other = variants.find((v) => v.id !== firstInStock.id && v.stock > 0);
  if (other) {
    const selected = await get(`/products/${product.slug}?v=${other.id}`);
    check("?v= selects that variant's SKU", selected.body.includes(other.sku), true);
    check(
      "?v= is reflected as the current option",
      selected.body.includes('aria-current="true"'),
      true,
    );
  }

  // A bogus variant id must fall back, not error.
  const bogus = await get(`/products/${product.slug}?v=does-not-exist`);
  check("unknown ?v= falls back instead of erroring", bogus.status, 200);
  check("fallback still shows a real SKU", bogus.body.includes(firstInStock.sku), true);

  // JSON-LD
  const ld = jsonLd(page.body);
  check("JSON-LD present and parseable", ld !== null, true);
  check("JSON-LD is a Product", ld?.["@type"], "Product");
  check("JSON-LD names the product", ld?.name, product.name);
  check(
    "JSON-LD offers match the variant count",
    ld?.offers?.["@type"] === "AggregateOffer"
      ? Number(ld.offers.offerCount)
      : 1,
    variants.length,
  );
  check(
    "JSON-LD advertises availability",
    String(ld?.offers?.availability).includes("InStock"),
    true,
  );
  check("JSON-LD escapes < so it cannot break out of the tag", page.body.includes("</script></script>"), false);
}

// --- sold-out handling
{
  const [soldOut] = await db.query(
    "SELECT slug, name FROM product WHERE status = 'PUBLISHED' AND totalStock = 0 LIMIT 1",
  );
  const page = await get(`/products/${soldOut.slug}`);
  check("sold-out product still has a page", page.status, 200);
  check("it says sold out", page.body.includes("Sold out"), true);
  check("and says every option is gone", page.body.includes("Every option is out of stock"), true);
}

// --- a product with only some variants sold out
{
  const [partial] = await db.query(
    `SELECT p.slug FROM product p
     JOIN productvariant v ON v.productId = p.id
     WHERE p.status = 'PUBLISHED' AND p.totalStock > 0
     GROUP BY p.id HAVING SUM(v.stock = 0) > 0 LIMIT 1`,
  );
  if (partial) {
    const page = await get(`/products/${partial.slug}`);
    check("partly sold-out product marks the dead option", page.body.includes("(sold out)"), true);
    check("but is not marked sold out overall", page.body.includes("Every option is out of stock"), false);
  }
}

// --- unpublished products are not reachable
{
  const drafts = await db.query(
    "SELECT slug FROM product WHERE status <> 'PUBLISHED'",
  );
  check("the seed has a draft to test with", drafts.length > 0, true);
  for (const draft of drafts) {
    await checkNotFound(`draft /products/${draft.slug}`, `/products/${draft.slug}`);
  }

  await checkNotFound("unknown product", "/products/not-a-real-product");
}

// ------------------------------------------------------------ 5. CMS pages
console.log("\n5. CMS pages");
{
  const pages = await db.query("SELECT slug, title, body, isPublished FROM page");
  const live = pages.filter((p) => p.isPublished);
  const hidden = pages.filter((p) => !p.isPublished);

  check("the seed has published pages", live.length > 0, true);
  check("and an unpublished one", hidden.length > 0, true);

  for (const page of live) {
    const res = await get(`/p/${page.slug}`);
    check(`/p/${page.slug} renders`, res.status, 200);
    check(`/p/${page.slug} shows its title`, res.body.includes(page.title), true);
  }

  for (const page of hidden) {
    await checkNotFound(`unpublished /p/${page.slug}`, `/p/${page.slug}`);
  }

  const home = await get("/");
  check(
    "published pages are linked in the footer",
    live.every((p) => home.body.includes(`/p/${p.slug}`)),
    true,
  );
  check(
    "the unpublished one is not",
    hidden.some((p) => home.body.includes(`/p/${p.slug}`)),
    false,
  );
}

// ---------------------------------------------------------------- 6. media
console.log("\n6. media");
{
  const [image] = await db.query(
    `SELECT i.path FROM productimage i JOIN product p ON p.id = i.productId
     WHERE p.status = 'PUBLISHED' LIMIT 1`,
  );
  const res = await fetch(BASE + image.path);
  check("product image is served", res.status, 200);
  check("with a long-lived immutable cache header", res.headers.get("cache-control"), "public, max-age=31536000, immutable");
  check("and nosniff", res.headers.get("x-content-type-options"), "nosniff");

  const traversal = await fetch(`${BASE}/media/../../package.json`, { redirect: "manual" });
  check("path traversal does not serve project files", traversal.status !== 200, true);
}

// ------------------------------------- 7. admin edits reach the storefront
console.log("\n7. cache invalidation after an admin edit");
{
  // The storefront reads through `use cache`. If the admin mutations did not
  // invalidate the matching tags, an edit would be invisible until the
  // cacheLife window lapsed -- which is exactly the bug this section exists to
  // catch, and it cannot be caught by testing either side alone.
  const decode = (v) => v.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const findForm = (html, markers) =>
    (html.match(/<form[\s\S]*?<\/form>/g) ?? []).find((f) =>
      markers.every((m) => f.includes(m)),
    );
  const actionFields = (form) => {
    const out = {};
    for (const input of form.match(/<input[^>]*>/g) ?? []) {
      const name = input.match(/name="(\$ACTION[^"]*)"/)?.[1];
      if (name) out[name] = decode(input.match(/value="([^"]*)"/)?.[1] ?? "");
    }
    return out;
  };

  let res = await fetch(`${BASE}/admin/login`);
  const loginFields = actionFields(findForm(await res.text(), ['name="password"']));
  const loginBody = new FormData();
  for (const [k, v] of Object.entries(loginFields)) loginBody.append(k, v);
  loginBody.append("email", process.env.SEED_ADMIN_EMAIL);
  loginBody.append("password", process.env.SEED_ADMIN_PASSWORD);
  res = await fetch(`${BASE}/admin/login`, {
    method: "POST",
    body: loginBody,
    redirect: "manual",
  });
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  check("signed in to the admin", Boolean(cookie), true);

  const [product] = await db.query(
    `SELECT id, name, slug, shortDesc, description, status, isFeatured,
            seoTitle, seoDesc, trackInventory, maxPerOrder
     FROM product WHERE status = 'PUBLISHED' AND isFeatured = 1 LIMIT 1`,
  );

  async function saveName(newName) {
    const page = await fetch(`${BASE}/admin/products/${product.id}`, {
      headers: { cookie },
    });
    const form = findForm(await page.text(), ['name="seoTitle"']);
    const body = new FormData();
    for (const [k, v] of Object.entries(actionFields(form))) body.append(k, v);
    body.append("name", newName);
    body.append("slug", product.slug);
    body.append("shortDesc", product.shortDesc ?? "");
    body.append("description", product.description ?? "");
    body.append("status", product.status);
    if (product.isFeatured) body.append("isFeatured", "on");
    body.append("categoryId", await mainCategoryId(product.id));
    body.append("seoTitle", product.seoTitle ?? "");
    body.append("seoDesc", product.seoDesc ?? "");
    // A checkbox left out of a replay reads as unchecked, so every one the
    // form carries has to be sent back or this save would untrack the product.
    if (Number(product.trackInventory) === 1) {
      body.append("trackInventory", "on");
    }
    body.append("maxPerOrder", String(product.maxPerOrder));
    const saved = await fetch(`${BASE}/admin/products/${product.id}`, {
      method: "POST",
      headers: { cookie, origin: BASE },
      body,
      redirect: "manual",
    });
    await saved.text();
    const [row] = await db.query("SELECT name FROM product WHERE id = ?", [
      product.id,
    ]);
    return row.name;
  }

  const probeName = `${product.name} CacheProbe`;
  check("admin saved the new name", await saveName(probeName), probeName);

  const pdp = await get(`/products/${product.slug}`);
  check("product page shows the edit immediately", pdp.body.includes(probeName), true);

  const home = await get("/");
  check("featured grid on the home page shows it too", home.body.includes(probeName), true);

  const search = await get(`/products?q=${encodeURIComponent(probeName)}`);
  check(
    "and it is findable by the new name",
    productSlugs(search.body).includes(product.slug),
    true,
  );

  check("reverted the name", await saveName(product.name), product.name);
  const after = await get(`/products/${product.slug}`);
  check("storefront reflects the revert", after.body.includes(probeName), false);
}

// --------------------------------------------- 8. home page composition
console.log("\n8. home page sections");
{
  const page = await get("/");
  const headerEnd = page.body.indexOf("</header>");
  check("the page has a header", headerEnd > 0, true);
  const header = page.body.slice(0, headerEnd);

  for (const [href, label] of [
    ["/", "Home"],
    ["/products", "Shop"],
    ["/sale", "Sale"],
    ["/p/about", "About us"],
    ["/p/contact", "Contact us"],
  ]) {
    check(
      `nav links ${label}`,
      header.includes(`href="${href}"`) && header.includes(label),
      true,
    );
  }
  check(
    "the nav does not list categories",
    /href="\/category\//.test(header),
    false,
  );

  // --- hero slider
  const slides = await db.query(
    "SELECT headline, imagePath, isActive FROM heroslide ORDER BY position",
  );
  const live = slides.filter((s) => s.isActive);
  check("the seed has active hero slides", live.length > 0, true);
  check(
    "every active slide headline is rendered",
    live.every((s) => page.text.includes(s.headline)),
    true,
  );
  check(
    "the slider is navigable without JS reading the DOM order",
    page.body.includes('aria-label="Previous slide"') &&
      page.body.includes('aria-label="Next slide"'),
    true,
  );

  // next/image rewrites raster sources through /_next/image?url=<encoded>, but
  // passes SVG through untouched -- the seed banners are SVG, real uploads are
  // not, so either form counts as "the image made it to the page".
  const references = (html, path) =>
    html.includes(path) || html.includes(encodeURIComponent(path));

  check(
    "the first slide's image is referenced",
    live[0].imagePath ? references(page.body, live[0].imagePath) : true,
    true,
  );

  // --- category icons (not cards, name under the icon)
  const shoppable = await db.query(
    `SELECT c.slug, c.name FROM category c
     JOIN productcategory pc ON pc.categoryId = c.id
     JOIN product p ON p.id = pc.productId AND p.status = 'PUBLISHED'
     WHERE c.isActive = 1 GROUP BY c.id ORDER BY c.position`,
  );
  check("the category row is labelled", page.text.includes("Shop by category"), true);
  check(
    "every shoppable category is in the icon row",
    shoppable.every(
      (c) =>
        page.body.includes(`href="/category/${c.slug}"`) &&
        page.text.includes(c.name),
    ),
    true,
  );

  // --- headings come from settings, not from the source
  const settingRows = await db.query(
    "SELECT `key`, value FROM setting WHERE `key` LIKE 'home.%'",
  );
  const home = new Map(settingRows.map((r) => [r.key, JSON.parse(r.value)]));

  check("featured heading comes from settings", page.text.includes(home.get("home.featured.title")), true);
  check("offers heading comes from settings", page.text.includes(home.get("home.offers.title")), true);
  check(
    "testimonials heading comes from settings",
    page.text.includes(home.get("home.testimonials.title")),
    true,
  );

  // --- split image / text block
  check("promo title is rendered", page.text.includes(home.get("home.promo.title")), true);
  check("promo body is rendered", page.text.includes(home.get("home.promo.body")), true);
  check(
    "promo button points where the admin set it",
    page.body.includes(`href="${home.get("home.promo.ctaHref")}"`),
    true,
  );
  check(
    "promo image is referenced",
    references(page.body, home.get("home.promo.imagePath")),
    true,
  );

  // --- testimonials come from approved reviews only
  const approved = await db.query(
    `SELECT r.authorName, r.body FROM review r
     JOIN product p ON p.id = r.productId
     WHERE r.isApproved = 1 AND p.status = 'PUBLISHED'
     ORDER BY r.createdAt DESC LIMIT 10`,
  );
  const pending = await db.query(
    "SELECT authorName, body FROM review WHERE isApproved = 0",
  );
  check("the seed has approved reviews", approved.length > 0, true);
  check("and one awaiting moderation", pending.length > 0, true);
  check(
    "approved reviews appear as testimonials",
    approved.every((r) => page.text.includes(r.authorName)),
    true,
  );
  check(
    "an unapproved review is nowhere on the page",
    pending.some((r) => page.text.includes(r.body)),
    false,
  );
}

// -------------------------------------------------------------- 9. /sale
console.log("\n9. offers page");
{
  const page = await get("/sale");
  check("sale page renders", page.status, 200);

  const discounted = await db.query(
    `SELECT DISTINCT p.slug FROM product p
     JOIN productvariant v ON v.productId = p.id
     WHERE p.status = 'PUBLISHED' AND p.totalStock > 0
       AND v.isActive = 1 AND v.compareAtMinor > v.priceMinor`,
  );
  check("the seed has discounted products", discounted.length > 0, true);

  const shown = productSlugs(page.body);
  check("every discounted product is listed", discounted.every((p) => shown.includes(p.slug)), true);

  const full = await db.query(
    `SELECT p.slug FROM product p
     WHERE p.status = 'PUBLISHED'
       AND NOT EXISTS (
         SELECT 1 FROM productvariant v
         WHERE v.productId = p.id AND v.isActive = 1
           AND v.compareAtMinor > v.priceMinor
       )`,
  );
  check(
    "nothing at full price is listed",
    full.some((p) => shown.includes(p.slug)),
    false,
  );
  check("discounts are labelled as a percentage", /-\d+%/.test(page.text), true);
}

// ----------------------------------------------------- 10. product reviews
console.log("\n10. reviews on the product page");
{
  const [target] = await db.query(
    `SELECT p.id, p.slug, p.ratingSum, p.ratingCount, COUNT(r.id) n
     FROM product p JOIN review r ON r.productId = p.id AND r.isApproved = 1
     WHERE p.status = 'PUBLISHED'
     GROUP BY p.id ORDER BY n DESC LIMIT 1`,
  );
  check("found a reviewed product", Boolean(target), true);

  const [{ sum, n }] = await db.query(
    "SELECT COALESCE(SUM(rating), 0) sum, COUNT(*) n FROM review WHERE productId = ? AND isApproved = 1",
    [target.id],
  );
  check("the denormalised rating count matches the reviews", Number(target.ratingCount), Number(n));
  check("the denormalised rating sum matches the reviews", Number(target.ratingSum), Number(sum));

  const page = await get(`/products/${target.slug}`);
  const average = Math.round((Number(sum) / Number(n)) * 10) / 10;
  check("PDP shows the average rating", page.text.includes(String(average)), true);
  check("PDP has a reviews section", page.body.includes('id="reviews"'), true);

  const reviews = await db.query(
    "SELECT authorName, body, isApproved FROM review WHERE productId = ?",
    [target.id],
  );
  check(
    "every approved review is rendered",
    reviews.filter((r) => r.isApproved).every((r) => page.text.includes(r.body)),
    true,
  );
  check(
    "an unapproved review on the same product is not",
    reviews.filter((r) => !r.isApproved).some((r) => page.text.includes(r.body)),
    false,
  );

  // A product nobody reviewed must not render an empty reviews block.
  const [unreviewed] = await db.query(
    `SELECT slug FROM product WHERE status = 'PUBLISHED' AND ratingCount = 0 LIMIT 1`,
  );
  if (unreviewed) {
    const bare = await get(`/products/${unreviewed.slug}`);
    check("an unreviewed product has no reviews section", bare.body.includes('id="reviews"'), false);
  }
}

// --------------------------------- 11. section toggles from the admin panel
console.log("\n11. turning a home section off from /admin/home");
{
  const decode = (v) => v.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const findForm = (html, markers) =>
    (html.match(/<form[\s\S]*?<\/form>/g) ?? []).find((f) =>
      markers.every((m) => f.includes(m)),
    );
  const actionFields = (form) => {
    const out = {};
    for (const input of form.match(/<input[^>]*>/g) ?? []) {
      const name = input.match(/name="(\$ACTION[^"]*)"/)?.[1];
      if (name) out[name] = decode(input.match(/value="([^"]*)"/)?.[1] ?? "");
    }
    return out;
  };

  let res = await fetch(`${BASE}/admin/login`);
  const loginFields = actionFields(findForm(await res.text(), ['name="password"']));
  const loginBody = new FormData();
  for (const [k, v] of Object.entries(loginFields)) loginBody.append(k, v);
  loginBody.append("email", process.env.SEED_ADMIN_EMAIL);
  loginBody.append("password", process.env.SEED_ADMIN_PASSWORD);
  res = await fetch(`${BASE}/admin/login`, {
    method: "POST",
    body: loginBody,
    redirect: "manual",
  });
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  check("signed in to the admin", Boolean(cookie), true);

  const SECTIONS = ["hero", "categories", "featured", "promo", "offers", "testimonials"];

  /** Submits the sections form with exactly `on` checked. */
  async function saveSections(on) {
    const screen = await fetch(`${BASE}/admin/home`, { headers: { cookie } });
    const form = findForm(await screen.text(), ['name="featured"']);
    const body = new FormData();
    for (const [k, v] of Object.entries(actionFields(form))) body.append(k, v);
    for (const key of on) body.append(key, "on");
    const saved = await fetch(`${BASE}/admin/home`, {
      method: "POST",
      headers: { cookie, origin: BASE },
      body,
      redirect: "manual",
    });
    await saved.text();
  }

  const [{ value: featuredTitleRaw }] = await db.query(
    "SELECT value FROM setting WHERE `key` = 'home.featured.title'",
  );
  const featuredTitle = JSON.parse(featuredTitleRaw);

  await saveSections(SECTIONS.filter((s) => s !== "featured"));
  const [{ value: stored }] = await db.query(
    "SELECT value FROM setting WHERE `key` = 'home.featured.enabled'",
  );
  check("the toggle is stored as a JSON boolean, so off is not absent", stored, "false");

  // The section's kicker, not its heading: the configured heading is the single
  // word "Featured", which also appears in the hero carousel's aria-label.
  const off = await get("/");
  check("the featured section is gone from the home page", off.text.includes("Hand-picked"), false);
  check("but the rest of the page is still there", off.text.includes("Shop by category"), true);

  await saveSections(SECTIONS);
  const on = await get("/");
  check(
    "switching it back on restores the section",
    on.text.includes("Hand-picked") && on.text.includes(featuredTitle),
    true,
  );
  check("and its products with it", productSlugs(on.body).length > 0, true);
}

// ------------------------------------------------------------------ 12. cart
console.log("\n12. cart");
{
  const decode = (v) => v.replace(/&quot;/g, '"').replace(/&amp;/g, "&");

  /**
   * Finds a form by markers inside it, never by where it sits in the document.
   * The streamed HTML does not deliver a row's markup and that row's forms in
   * the same order, so "the first form after this text" picks the wrong row.
   */
  const findForm = (html, markers) =>
    (html.match(/<form[\s\S]*?<\/form>/g) ?? []).find((f) =>
      markers.every((m) => f.includes(m)),
    );

  /**
   * Every named input a browser would send: the Server Action's own
   * `$ACTION_*` fields, the hidden ids the form carries, and the visible
   * defaults. Explicit values passed to submit() override these, which is what
   * typing in a field amounts to.
   */
  const formFields = (form) => {
    const out = {};
    for (const input of form.match(/<input[^>]*>/g) ?? []) {
      const name = input.match(/name="([^"]*)"/)?.[1];
      if (!name) continue;
      out[name] = decode(input.match(/value="([^"]*)"/)?.[1] ?? "");
    }
    return out;
  };

  /** One visitor: a cookie jar plus GET/POST that keep it up to date. */
  function visitor() {
    const jar = new Map();
    const header = () =>
      [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");

    function absorb(res) {
      for (const raw of res.headers.getSetCookie?.() ?? []) {
        const [pair] = raw.split(";");
        const eq = pair.indexOf("=");
        if (eq <= 0) continue;
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        // An empty value is a cleared cookie, which a browser forgets.
        if (value === "") jar.delete(name);
        else jar.set(name, value);
      }
    }

    return {
      token: () => jar.get("cart_token"),
      async get(path) {
        const res = await fetch(BASE + path, {
          headers: jar.size ? { cookie: header() } : {},
          redirect: "manual",
        });
        absorb(res);
        const raw = await res.text();
        const body = normalize(raw);
        return { status: res.status, raw, body, text: decodeEntities(body) };
      },
      /** Replays a rendered form, exactly as a browser with no JavaScript would. */
      async submit(path, form, fields) {
        const body = new FormData();
        const merged = { ...formFields(form), ...fields };
        for (const [k, v] of Object.entries(merged)) body.append(k, String(v));
        const res = await fetch(BASE + path, {
          method: "POST",
          headers: { ...(jar.size ? { cookie: header() } : {}), origin: BASE },
          body,
          redirect: "manual",
        });
        absorb(res);
        const raw = await res.text();
        const page = normalize(raw);
        return { status: res.status, raw, body: page, text: decodeEntities(page) };
      },
    };
  }

  const settingRows = await db.query(
    "SELECT `key`, value FROM setting WHERE `key` IN ('store.currency','store.locale','shipping.flatMinor','shipping.freeThresholdMinor')",
  );
  const setting = Object.fromEntries(
    settingRows.map((row) => [row.key, JSON.parse(row.value)]),
  );
  const currency = setting["store.currency"];
  const locale = setting["store.locale"];
  const flatShipping = Number(setting["shipping.flatMinor"]);
  const freeOver = Number(setting["shipping.freeThresholdMinor"]);

  /** The same formatting lib/money.ts uses, so the assertion reads the page. */
  const fmt = (minor) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
    }).format(minor / 100);

  const VARIANT_SQL = `
    SELECT v.id, v.stock, v.priceMinor, v.label, p.id AS productId, p.slug, p.name,
           (SELECT COUNT(*) FROM productoption o WHERE o.productId = p.id) AS opts
    FROM product p
    JOIN productvariant v ON v.productId = p.id
    WHERE p.status = 'PUBLISHED' AND v.isActive = 1 AND v.stock >= ?`;

  const [deep] = await db.query(
    `${VARIANT_SQL} ORDER BY v.stock DESC LIMIT 1`,
    [25],
  );
  const [other] = await db.query(
    `${VARIANT_SQL} AND p.slug <> ? ORDER BY v.stock DESC LIMIT 1`,
    [4, deep.slug],
  );
  check("found a deeply stocked variant to test with", deep.stock >= 25, true);

  const originalStock = Number(deep.stock);
  const price = Number(deep.priceMinor);

  const rowsFor = (token) =>
    db.query(
      `SELECT i.id, i.variantId, i.qty FROM cartitem i
       JOIN cart c ON c.id = i.cartId WHERE c.token = ? ORDER BY i.addedAt`,
      [token],
    );

  // --- a visitor with no cookie has no cart, and no cart row is created
  const [{ n: cartsBefore }] = await db.query("SELECT COUNT(*) n FROM cart");
  const stranger = visitor();
  {
    const page = await stranger.get("/cart");
    check("an empty cart renders", page.status, 200);
    check("it says so", page.text.includes("Nothing in here yet"), true);
    check(
      "a cart is not indexed",
      /name="robots"[^>]*content="[^"]*noindex/.test(page.raw),
      true,
    );
    const home = await stranger.get("/");
    check(
      "the header badge reads as empty",
      home.raw.includes('aria-label="Cart, empty"'),
      true,
    );
    const [{ n: after }] = await db.query("SELECT COUNT(*) n FROM cart");
    check("looking at a cart does not create one", Number(after), Number(cartsBefore));
    check("and sets no cookie", stranger.token() ?? null, null);
  }

  // --- adding from the real product page form
  const shopper = visitor();
  {
    const pdp = await shopper.get(`/products/${deep.slug}?v=${deep.id}`);
    const form = findForm(pdp.body, [`name="variantId" value="${deep.id}"`]);
    check("the product page offers an add-to-cart form", Boolean(form), true);

    const posted = await shopper.submit(
      `/products/${deep.slug}?v=${deep.id}`,
      form,
      { qty: 2 },
    );
    check("adding to the cart confirms", posted.text.includes("Added"), true);
    check("and sets an opaque cart cookie", Boolean(shopper.token()), true);
    check(
      "which is not a database id",
      posted.raw.includes(shopper.token() ?? "x"),
      false,
    );

    const rows = await rowsFor(shopper.token());
    check("one line is stored", rows.length, 1);
    check("with the quantity asked for", Number(rows[0]?.qty), 2);
    check("for the variant that was on screen", rows[0]?.variantId, deep.id);
    check(
      "the badge in the same response already shows it",
      posted.raw.includes('aria-label="Cart, 2 items"'),
      true,
    );
  }

  // --- the badge follows the visitor around the site
  {
    const home = await shopper.get("/");
    check(
      "the badge shows the count on another page",
      home.raw.includes('aria-label="Cart, 2 items"'),
      true,
    );
  }

  // --- the cart page itself
  {
    const page = await shopper.get("/cart");
    check("the cart lists the product", page.text.includes(deep.name), true);
    check(
      "priced per unit from the variant, live",
      page.text.includes(`${fmt(price)} each`),
      true,
    );
    check("with a line total", page.text.includes(fmt(price * 2)), true);
    const subtotal = price * 2;
    const shipping = subtotal >= freeOver ? 0 : flatShipping;
    check(
      "and the shipping rule from the store settings",
      page.text.includes(shipping === 0 ? "Free" : fmt(shipping)),
      true,
    );
    check("plus a total", page.text.includes(fmt(subtotal + shipping)), true);
    check(
      "and a way back to the shop",
      page.text.includes("Continue shopping"),
      true,
    );
  }

  // --- adding the same variant tops the line up instead of duplicating it
  {
    const pdp = await shopper.get(`/products/${deep.slug}?v=${deep.id}`);
    const form = findForm(pdp.body, [`name="variantId" value="${deep.id}"`]);
    await shopper.submit(`/products/${deep.slug}?v=${deep.id}`, form, { qty: 1 });
    const rows = await rowsFor(shopper.token());
    check("adding the same option again keeps one line", rows.length, 1);
    check("and tops it up", Number(rows[0]?.qty), 3);
  }

  // --- the per-line ceiling
  let itemId;
  {
    const page = await shopper.get("/cart");
    const rows = await rowsFor(shopper.token());
    itemId = rows[0].id;
    const form = findForm(page.body, [`id="qty-${itemId}"`]);
    check("each line has its own quantity form", Boolean(form), true);

    const posted = await shopper.submit("/cart", form, { qty: 999 });
    const after = await rowsFor(shopper.token());
    check("a silly quantity is capped at the per-line limit", Number(after[0].qty), 20);
    check(
      "and the cap is explained",
      posted.text.includes("20 of one item is the most one order may have"),
      true,
    );
  }

  // --- stock is the real ceiling, re-read at submit time
  {
    await db.query("UPDATE productvariant SET stock = 5 WHERE id = ?", [deep.id]);
    const page = await shopper.get("/cart");
    const form = findForm(page.body, [`id="qty-${itemId}"`]);
    const posted = await shopper.submit("/cart", form, { qty: 9 });
    const after = await rowsFor(shopper.token());
    check("a quantity above stock is capped at stock", Number(after[0].qty), 5);
    check("and says how many are left", posted.text.includes("Only 5 left"), true);
  }

  // --- a line whose stock fell is shown, not silently emptied
  {
    await db.query("UPDATE productvariant SET stock = 1 WHERE id = ?", [deep.id]);
    const page = await shopper.get("/cart");
    check("stock below the quantity held is flagged", page.text.includes("Only 1 left"), true);
    check(
      "the shopper is told what to do about it",
      page.text.includes("Lower the quantity to check out"),
      true,
    );
    check(
      "only what can ship is priced",
      page.text.includes(fmt(price * 1)),
      true,
    );
    check(
      "and the cart warns before checkout",
      page.text.includes("Some items need a change before you can check out"),
      true,
    );
  }

  // --- sold out is refused at submit time, however stale the page
  {
    await db.query("UPDATE productvariant SET stock = 0 WHERE id = ?", [deep.id]);
    const pdp = await shopper.get(`/products/${deep.slug}?v=${deep.id}`);
    const form = findForm(pdp.body, [`name="variantId" value="${deep.id}"`]);
    check("the add form is still on the cached page", Boolean(form), true);

    const before = await rowsFor(shopper.token());
    const posted = await shopper.submit(
      `/products/${deep.slug}?v=${deep.id}`,
      form,
      { qty: 1 },
    );
    const after = await rowsFor(shopper.token());
    check("adding a sold-out variant is refused", posted.text.includes("just sold out"), true);
    check("and changes nothing", Number(after[0].qty), Number(before[0].qty));

    const cart = await shopper.get("/cart");
    check("the cart marks the line sold out", cart.text.includes("Sold out"), true);
    check("and drops it from the total", cart.text.includes(fmt(0)), true);
  }

  // --- a product pulled from the storefront cannot be bought from a cart
  {
    await db.query("UPDATE productvariant SET stock = ? WHERE id = ?", [
      originalStock,
      deep.id,
    ]);
    await db.query("UPDATE product SET status = 'DRAFT' WHERE id = ?", [
      deep.productId,
    ]);
    const page = await shopper.get("/cart");
    check("a withdrawn product shows as unavailable", page.text.includes("Unavailable"), true);
    check(
      "with no price in the total",
      page.text.includes("We no longer sell this one"),
      true,
    );

    const pdp = await shopper.get(`/products/${deep.slug}?v=${deep.id}`);
    const form = findForm(pdp.body, [`name="variantId" value="${deep.id}"`]);
    if (form) {
      const posted = await shopper.submit(
        `/products/${deep.slug}?v=${deep.id}`,
        form,
        { qty: 1 },
      );
      check(
        "and it cannot be added from a cached page either",
        posted.text.includes("no longer available"),
        true,
      );
    }
    await db.query("UPDATE product SET status = 'PUBLISHED' WHERE id = ?", [
      deep.productId,
    ]);
  }

  // --- one visitor cannot touch another's cart
  {
    const intruder = visitor();
    const pdp = await intruder.get(`/products/${other.slug}?v=${other.id}`);
    const theirForm = findForm(pdp.body, [`name="variantId" value="${other.id}"`]);
    await intruder.submit(`/products/${other.slug}?v=${other.id}`, theirForm, {
      qty: 1,
    });
    check("a second visitor gets a separate cart", Boolean(intruder.token()), true);
    check(
      "with its own token",
      intruder.token() !== shopper.token(),
      true,
    );

    // The intruder replays the shopper's own rendered forms, which carry the
    // shopper's line id, but sends them with the intruder's cookie.
    const victimCart = await shopper.get("/cart");
    const victimQty = findForm(victimCart.body, [`id="qty-${itemId}"`]);
    const victimRemove = findForm(victimCart.body, [
      `aria-label="Remove ${deep.name} from your cart"`,
    ]);
    check("the victim's remove form was found by its label", Boolean(victimRemove), true);

    await intruder.submit("/cart", victimQty, { qty: 1 });
    await intruder.submit("/cart", victimRemove, {});

    const victimRows = await rowsFor(shopper.token());
    check("the first visitor's line survives a forged quantity change", victimRows.length, 1);
    check("at the quantity they set", Number(victimRows[0].qty), 5);
    const intruderRows = await rowsFor(intruder.token());
    check("and the intruder's own cart is untouched", intruderRows.length, 1);

    await db.query("DELETE FROM cart WHERE token = ?", [intruder.token()]);
  }

  // --- removing a line, and emptying the cart
  {
    const page = await shopper.get("/cart");
    const removeForm = findForm(page.body, [
      `aria-label="Remove ${deep.name} from your cart"`,
    ]);
    await shopper.submit("/cart", removeForm, {});
    check("removing a line deletes it", (await rowsFor(shopper.token())).length, 0);

    const empty = await shopper.get("/cart");
    check("the cart is empty again", empty.text.includes("Nothing in here yet"), true);
    check(
      "and the badge goes back to empty",
      empty.raw.includes('aria-label="Cart, empty"'),
      true,
    );

    // Two lines, then the Empty cart button.
    for (const variant of [deep, other]) {
      const pdp = await shopper.get(`/products/${variant.slug}?v=${variant.id}`);
      const form = findForm(pdp.body, [`name="variantId" value="${variant.id}"`]);
      await shopper.submit(`/products/${variant.slug}?v=${variant.id}`, form, {
        qty: 1,
      });
    }
    check("two different variants are two lines", (await rowsFor(shopper.token())).length, 2);

    const full = await shopper.get("/cart");
    const clear = findForm(full.body, ["Empty cart"]);
    await shopper.submit("/cart", clear, {});
    check("emptying the cart removes every line", (await rowsFor(shopper.token())).length, 0);
    check(
      "but keeps the cart itself, so the cookie stays valid",
      (await db.query("SELECT id FROM cart WHERE token = ?", [shopper.token()])).length,
      1,
    );
  }

  // --- cleanup: the carts this section created, and the stock it moved
  await db.query("DELETE FROM cart WHERE token = ?", [shopper.token()]);
  await db.query("UPDATE productvariant SET stock = ? WHERE id = ?", [
    originalStock,
    deep.id,
  ]);
  await resyncRollupFor(deep.id);
  const [{ n: cartsAfter }] = await db.query("SELECT COUNT(*) n FROM cart");
  check("no test carts are left behind", Number(cartsAfter), Number(cartsBefore));
  const [restored] = await db.query(
    "SELECT stock, (SELECT status FROM product WHERE id = ?) AS status FROM productvariant WHERE id = ?",
    [deep.productId, deep.id],
  );
  check("stock is back where it started", Number(restored.stock), originalStock);
  check("and the product is published again", restored.status, "PUBLISHED");
}

// ------------------------------------------- 13. checkout and the COD order
console.log("\n13. checkout and the order");
{
  const settingRows = await db.query(
    "SELECT `key`, value FROM setting WHERE `key` IN ('store.currency','store.locale','store.country','shipping.flatMinor','shipping.freeThresholdMinor')",
  );
  const setting = Object.fromEntries(
    settingRows.map((row) => [row.key, JSON.parse(row.value)]),
  );
  const currency = setting["store.currency"];
  const locale = setting["store.locale"];
  const storeCountry = setting["store.country"];
  const flatShipping = Number(setting["shipping.flatMinor"]);
  const freeOver = Number(setting["shipping.freeThresholdMinor"]);
  const fmt = (minor) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
    }).format(minor / 100);

  const DETAILS = {
    customerName: "E2E Buyer",
    email: "e2e-buyer@example.com",
    phone: "+1 555 0199",
    address1: "9 Harness Lane",
    address2: "Unit 2",
    city: "Probeton",
    state: "PB",
    postalCode: "99001",
    country: "Testland",
    notes: "Ring the bell twice",
  };

  const [deep] = await db.query(
    `SELECT v.id, v.stock, v.priceMinor, v.label, p.slug, p.name
     FROM product p JOIN productvariant v ON v.productId = p.id
     WHERE p.status = 'PUBLISHED' AND v.isActive = 1 AND v.stock >= 25
     ORDER BY v.stock DESC LIMIT 1`,
  );
  const price = Number(deep.priceMinor);
  const deepStock = Number(deep.stock);

  const [{ n: ordersBefore }] = await db.query(
    "SELECT COUNT(*) n FROM `order`",
  );
  const [{ n: itemsBefore }] = await db.query(
    "SELECT COUNT(*) n FROM orderitem",
  );
  const orderCount = async () =>
    Number((await db.query("SELECT COUNT(*) n FROM `order`"))[0].n);
  const stockOf = async (id) =>
    Number(
      (await db.query("SELECT stock FROM productvariant WHERE id = ?", [id]))[0]
        .stock,
    );
  const cartLines = async (token) =>
    db.query(
      `SELECT i.id, i.qty FROM cartitem i JOIN cart c ON c.id = i.cartId
       WHERE c.token = ?`,
      [token],
    );

  /** Puts `qty` of a variant in this visitor's cart through the real form. */
  async function addToCart(who, variant, qty) {
    const pdp = await who.get(`/products/${variant.slug}?v=${variant.id}`);
    const form = findForm(pdp.body, [`name="variantId" value="${variant.id}"`]);
    return who.submit(`/products/${variant.slug}?v=${variant.id}`, form, { qty });
  }

  // --- nothing to check out
  {
    const stranger = visitor();
    const page = await stranger.get("/checkout");
    check("checkout with an empty cart renders", page.status, 200);
    check(
      "and says there is nothing to buy",
      page.text.includes("There is nothing to check out"),
      true,
    );
    check(
      "it offers no form",
      Boolean(findForm(page.body, ['name="customerName"'])),
      false,
    );
    check("and is not indexed", /name="robots"[^>]*content="[^"]*noindex/.test(page.raw), true);
  }

  const buyer = visitor();
  await addToCart(buyer, deep, 2);

  // --- guest or account, asked once and answered in the URL
  {
    const asked = await buyer.get("/checkout");
    check(
      "a signed-out shopper is asked how they want to order",
      asked.text.includes("How would you like to order?"),
      true,
    );
    check(
      "the delivery form is not offered until they answer",
      Boolean(findForm(asked.body, ['name="customerName"'])),
      false,
    );
    check(
      "guest is one of the answers",
      asked.raw.includes('href="/checkout?as=guest"'),
      true,
    );
    check(
      "signing in is the other, and it comes back here",
      asked.raw.includes('href="/account/login?next=checkout"'),
      true,
    );
    check(
      "so does making an account on the spot",
      asked.raw.includes('href="/account/register?next=checkout"'),
      true,
    );
    // The question is not a wall: what they are buying is priced beside it,
    // so nobody has to answer to find out what the total is.
    check(
      "what is being bought is shown while they decide",
      asked.text.includes(deep.name),
      true,
    );

    check(
      "and the question is not indexed either",
      /name="robots"[^>]*content="[^"]*noindex/.test(asked.raw),
      true,
    );
  }

  // --- the checkout screen
  let checkoutForm;
  {
    const page = await buyer.get(GUEST_CHECKOUT);
    checkoutForm = findForm(page.body, ['name="customerName"']);
    check("checkout offers a delivery form", Boolean(checkoutForm), true);
    check(
      "and stops asking once the answer is in the URL",
      page.text.includes("How would you like to order?"),
      false,
    );
    check(
      "it says plainly that this order is a guest one",
      page.text.includes("Ordering as a guest"),
      true,
    );
    check(
      "prefilled with the store's own country",
      page.raw.includes(`name="country"`) && page.text.includes(storeCountry),
      true,
    );
    check("it lists what is being bought", page.text.includes(deep.name), true);

    const subtotal = price * 2;
    const shipping = subtotal >= freeOver ? 0 : flatShipping;
    check("with the subtotal from the cart", page.text.includes(fmt(subtotal)), true);
    check(
      "the shipping rule from the settings",
      page.text.includes(shipping === 0 ? "Free" : fmt(shipping)),
      true,
    );
    check(
      "and a total to pay on delivery",
      page.text.includes(fmt(subtotal + shipping)),
      true,
    );
    check(
      "it says payment is cash on delivery",
      page.text.toLowerCase().includes("cash on delivery"),
      true,
    );
    check("and takes no card details", page.raw.includes('autoComplete="cc-number"'), false);
  }

  // --- bad details place no order
  {
    const before = await orderCount();
    const rejected = await buyer.submit(GUEST_CHECKOUT, checkoutForm, {
      ...DETAILS,
      customerName: "",
      email: "not-an-email",
    });
    check("invalid details do not redirect", rejected.location, null);
    check(
      "the missing name is reported",
      rejected.text.includes("Enter the recipient's name"),
      true,
    );
    check(
      "and so is the bad email",
      rejected.text.includes("Enter an email we can reach you at"),
      true,
    );
    check("no order is created", await orderCount(), before);
    check("the cart is untouched", (await cartLines(buyer.cookie("cart_token"))).length, 1);
    check("and no stock is taken", await stockOf(deep.id), deepStock);
  }

  // --- the form carries the price, and a changed one is refused
  {
    // The form carries the quote the shopper is looking at. That is what makes
    // "the price moved while you were typing" visible instead of silent -- and
    // it is only ever compared, so a lowered total cannot buy anything cheaply.
    const before = await orderCount();
    const subtotal = price * 2;
    const shipping = subtotal >= freeOver ? 0 : flatShipping;
    const quoted = formFields(checkoutForm);

    check(
      "the form carries the quoted subtotal",
      Number(quoted.quotedSubtotalMinor),
      subtotal,
    );
    check("the shipping it was quoted", Number(quoted.quotedShippingMinor), shipping);
    check("and the total", Number(quoted.quotedTotalMinor), subtotal + shipping);
    check(
      "plus a fingerprint of the lines",
      quoted.quotedLines,
      `${deep.id}:2:${price}`,
    );

    const lowered = await buyer.submit(GUEST_CHECKOUT, checkoutForm, {
      ...DETAILS,
      quotedSubtotalMinor: "1",
      quotedShippingMinor: "0",
      quotedTotalMinor: "1",
    });
    check("a lowered total does not place an order", lowered.location, null);
    check("nothing is stored", await orderCount(), before);
    check("and no stock moves", await stockOf(deep.id), deepStock);

    const rewritten = await buyer.submit(GUEST_CHECKOUT, checkoutForm, {
      ...DETAILS,
      quotedLines: `${deep.id}:99:1`,
    });
    check("a rewritten line list is refused too", rewritten.location, null);
    check("still nothing stored", await orderCount(), before);
    check("the cart is untouched by either", (await cartLines(buyer.cookie("cart_token"))).length, 1);
  }

  /**
   * Order email, switched on for the order below.
   *
   * "log" writes each message to the server log instead of sending it, so the
   * whole path runs -- compose, send, record it on the order -- with nothing
   * leaving the machine and no mail server to stand up. The rows are written
   * straight to the table because lib/mail.ts reads them uncached, and the
   * admin harness is where the form itself is tested.
   */
  const mailSetting = async (key, value) =>
    db.query("UPDATE setting SET value = ? WHERE `key` = ?", [
      JSON.stringify(value),
      key,
    ]);
  await mailSetting("mail.mode", "log");
  await mailSetting("mail.fromAddress", "orders@example.com");
  await mailSetting("mail.notifyAddress", "shop@example.com");

  // --- the order itself
  let orderNumber;
  {
    const subtotal = price * 2;
    const shipping = subtotal >= freeOver ? 0 : flatShipping;

    /**
     * The extra fields are the point: a form that could set its own totals, or
     * its own quantity, would let anyone buy at a price of their choosing.
     * Everything priced comes from the cart cookie and the database.
     */
    const placed = await buyer.submit(GUEST_CHECKOUT, checkoutForm, {
      ...DETAILS,
      subtotalMinor: "1",
      shippingMinor: "0",
      totalMinor: "1",
      discountMinor: "9999",
      qty: "99",
      status: "DELIVERED",
      paymentStatus: "PAID",
    });

    check("a good order redirects", placed.status, 303);
    check(
      "to its own receipt URL",
      /^\/order\/ORD-\d{6}-[ACDEFGHJKLMNPQRTUVWXY2345679]{6}$/.test(
        placed.location ?? "",
      ),
      true,
    );
    orderNumber = (placed.location ?? "").replace("/order/", "");

    const [order] = await db.query(
      "SELECT * FROM `order` WHERE number = ?",
      [orderNumber],
    );
    check("the order is stored", Boolean(order), true);
    check("with the subtotal computed from the cart", Number(order.subtotalMinor), subtotal);
    check("the shipping the store charges", Number(order.shippingMinor), shipping);
    check("the total the two add up to", Number(order.totalMinor), subtotal + shipping);
    check("no discount anybody asked for", Number(order.discountMinor), 0);
    check("the status the form could not set", order.status, "PENDING");
    check("unpaid, because the courier collects", order.paymentStatus, "UNPAID");
    check("paid in cash on delivery", order.paymentMethod, "COD");
    check("the delivery details as typed", order.customerName, DETAILS.customerName);
    check("including the optional ones", order.address2, DETAILS.address2);
    check("and the note", order.notes, DETAILS.notes);

    const items = await db.query(
      "SELECT * FROM orderitem WHERE orderId = ?",
      [order.id],
    );
    check("one line was ordered", items.length, 1);
    check("at the quantity in the cart, not the form", Number(items[0].qty), 2);
    check("priced from the variant", Number(items[0].unitPriceMinor), price);
    check("with the line total multiplied out", Number(items[0].lineTotalMinor), price * 2);
    check("the product name snapshotted", items[0].productName, deep.name);
    check("and the SKU with it", Boolean(items[0].sku), true);

    const events = await db.query(
      "SELECT type FROM orderevent WHERE orderId = ?",
      [order.id],
    );
    check(
      "the order has a placed event",
      events.filter((e) => e.type === "PLACED").map((e) => e.type),
      ["PLACED"],
    );

    /**
     * The confirmation goes out after the response, so the rows it writes
     * land a moment after the redirect: the customer's copy, and the shop's.
     * Polling is the honest way to wait for work that was deliberately moved
     * off the request.
     */
    const emailsOnOrder = async (want) => {
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const rows = await db.query(
          "SELECT message FROM orderevent WHERE orderId = ? AND type = 'EMAIL' ORDER BY id",
          [order.id],
        );
        if (rows.length >= want) return rows.map((row) => row.message);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return [];
    };
    const sent = await emailsOnOrder(2);
    check("placing an order emails the buyer and the shop", sent.length, 2);
    check(
      "the confirmation goes to the address on the order",
      sent[0]?.includes(DETAILS.email) &&
        sent[0]?.includes("Order confirmation emailed"),
      true,
    );
    check(
      "and the shop gets its own copy",
      sent[1]?.includes("shop@example.com"),
      true,
    );

    check("stock was taken", await stockOf(deep.id), deepStock - 2);
    check(
      "and the cart emptied in the same breath",
      (await cartLines(buyer.cookie("cart_token"))).length,
      0,
    );

    // Back off straight away: every order placed later in this run would
    // otherwise write email events the sections after this do not expect.
    await mailSetting("mail.mode", "off");
    await mailSetting("mail.notifyAddress", "");
    const [{ value: modeNow }] = await db.query(
      "SELECT value FROM setting WHERE `key` = 'mail.mode'",
    );
    check("and email is off again for the rest of the run", modeNow, '"off"');
  }

  // --- the receipt
  {
    const receipt = await buyer.get(`/order/${orderNumber}`);
    check("the buyer can see the receipt", receipt.status, 200);
    check("it confirms the order", receipt.text.includes("Order confirmed"), true);
    check("shows the order number", receipt.text.includes(orderNumber), true);
    check("what was bought", receipt.text.includes(deep.name), true);
    check("where it is going", receipt.text.includes(DETAILS.address1), true);
    check("what is owed on delivery", receipt.text.includes("Due on delivery"), true);
    check("and that it is a cash order", receipt.text.includes("Cash on delivery"), true);

    /*
     * And that the receipt keeps up when the money moves.
     *
     * It used to print "Due on delivery" whatever had happened, so an order
     * whose cash the courier had already handed over still told the customer
     * they owed the full amount -- while the member portal, showing the same
     * order, said "Paid". Guests are most of a shop that does not require an
     * account, and the receipt is the only view they have.
     *
     * The payment state is moved in the database rather than through the
     * admin, because this harness is the storefront's and has no admin
     * session; what is under test is what the receipt renders.
     */
    for (const [state, label, blurb] of [
      ["PAID", "Paid", "Collected on delivery."],
      ["REFUNDED", "Refunded", "Refunded to you."],
      ["UNPAID", "Due on delivery", "to pay on delivery."],
    ]) {
      await db.query("UPDATE `order` SET paymentStatus = ? WHERE number = ?", [
        state,
        orderNumber,
      ]);
      const seen = await buyer.get(`/order/${orderNumber}`);
      check(`a ${state.toLowerCase()} order reads as "${label}"`, seen.text.includes(label), true);
      check(`and explains it: ${blurb}`, seen.text.includes(blurb), true);
    }
    check(
      "a receipt is never indexed or followed",
      /name="robots"[^>]*content="[^"]*noindex/.test(receipt.raw) &&
        /name="robots"[^>]*content="[^"]*nofollow/.test(receipt.raw),
      true,
    );

    // Someone else with the URL gets nothing, and learns nothing.
    const stranger = visitor();
    const denied = await stranger.get(`/order/${orderNumber}`);
    check("a stranger with the URL sees no customer", denied.text.includes(DETAILS.customerName), false);
    check("no address", denied.text.includes(DETAILS.address1), false);
    check("no phone number", denied.text.includes(DETAILS.phone), false);
    check(
      "and is told why, without being told the order exists",
      denied.text.includes("cannot show this order here"),
      true,
    );

    // A forged receipt cookie is refused: the signature is what grants access.
    const forger = visitor();
    forger.forge("order_receipts", `{"orders":["${orderNumber}"]}`);
    const forged = await forger.get(`/order/${orderNumber}`);
    check(
      "an unsigned receipt cookie grants nothing",
      forged.text.includes(DETAILS.customerName),
      false,
    );
    forger.forge("order_receipts", "eyJhbGciOiJIUzI1NiJ9.eyJvcmRlcnMiOlsiWCJdfQ.bad");
    const tampered = await forger.get(`/order/${orderNumber}`);
    check(
      "and a tampered signature grants nothing either",
      tampered.text.includes(DETAILS.customerName),
      false,
    );
  }

  // --- finding the receipt again from another browser
  {
    // The cookie is the fast path; this is the one for somebody who cleared it
    // or picked up their phone. Both halves are required, and a wrong one is
    // refused in exactly the same words as an order number that does not
    // exist. Each visitor carries its own address so the rate limiter buckets
    // them separately -- see the last block here, which deliberately trips it.
    const run = Math.floor(Math.random() * 250) + 1;
    const mover = visitor({ forwardedFor: `10.9.${run}.11` });

    const denied = await mover.get(`/order/${orderNumber}`);
    check("another browser is refused the receipt", denied.text.includes(DETAILS.address1), false);
    const form = findForm(denied.body, ['name="contact"']);
    check("and is offered a way to prove it is theirs", Boolean(form), true);
    check("with the order number already in the field", form.includes(orderNumber), true);

    const wrong = await mover.submit(`/order/${orderNumber}`, form, {
      number: orderNumber,
      contact: "someone-else@example.com",
    });
    check("the wrong contact grants nothing", wrong.location, null);
    const stillHidden = await mover.get(`/order/${orderNumber}`);
    check("the receipt stays hidden", stillHidden.text.includes(DETAILS.address1), false);

    // Case and spacing are the shopper's business, not the lookup's.
    const right = await mover.submit(`/order/${orderNumber}`, form, {
      number: orderNumber.toLowerCase(),
      contact: DETAILS.email.toUpperCase(),
    });
    check("the right email opens it", right.location, `/order/${orderNumber}`);
    const opened = await mover.get(`/order/${orderNumber}`);
    check("and the receipt is readable now", opened.text.includes(DETAILS.address1), true);
    check("including what was ordered", opened.text.includes(deep.name), true);

    // The phone number on the order works just as well, from /order/lookup.
    const caller = visitor({ forwardedFor: `10.9.${run}.12` });
    const lookupPage = await caller.get("/order/lookup");
    check("/order/lookup renders", lookupPage.status, 200);
    check("and is not indexed", /name="robots"[^>]*content="[^"]*noindex/.test(lookupPage.raw), true);
    const lookupForm = findForm(lookupPage.body, ['name="contact"']);
    check("it offers the same two fields", Boolean(lookupForm), true);
    const byPhone = await caller.submit("/order/lookup", lookupForm, {
      number: orderNumber,
      contact: DETAILS.phone,
    });
    check("the phone number on the order works too", byPhone.location, `/order/${orderNumber}`);

    // An order number nobody has placed is refused the same way, so the form
    // cannot be used to find out which numbers are real.
    const prober = visitor({ forwardedFor: `10.9.${run}.13` });
    const probe = await prober.submit("/order/lookup", lookupForm, {
      number: "ORD-200101-ACDEFG",
      contact: DETAILS.email,
    });
    check("an order that does not exist is refused", probe.location, null);
    check(
      "and the refusal says nothing either way",
      probe.text.includes("could not match that order number"),
      true,
    );

    // Guessing is the whole threat, so guessing has to be slow.
    const flooder = visitor({ forwardedFor: `10.9.${run}.14` });
    let last = { location: "x", text: "" };
    for (let attempt = 0; attempt < 9; attempt += 1) {
      last = await flooder.submit("/order/lookup", lookupForm, {
        number: orderNumber,
        contact: `guess${attempt}@example.com`,
      });
    }
    check("a flood of guesses never gets in", last.location, null);
    check(
      "and is cut off rather than merely refused",
      last.text.includes("Too many attempts"),
      true,
    );
  }

  // --- a resubmitted order form buys nothing twice
  {
    // The cart was emptied inside the order transaction, so a replay of the
    // same form finds nothing to buy. placeOrder() refuses it; what the
    // shopper sees is the empty-cart panel, because the form is no longer
    // rendered for the message to appear in.
    const before = await orderCount();
    const again = await buyer.submit(GUEST_CHECKOUT, checkoutForm, DETAILS);
    check("replaying the order form does not redirect", again.location, null);
    // Asserted on a fresh GET, not on the POST body: in dev the post-action
    // re-render of a dynamic hole hits the documented Next cookies invariant
    // and the response carries only the prerendered shell.
    const reloaded = await buyer.get(GUEST_CHECKOUT);
    check(
      "and there is nothing left to buy",
      reloaded.text.includes("There is nothing to check out"),
      true,
    );
    check("no second order appears", await orderCount(), before);
    check("nor is more stock taken", await stockOf(deep.id), deepStock - 2);
  }

  // --- a basket that cannot ship is refused server-side, not just in the UI
  {
    await addToCart(buyer, deep, 2);
    await db.query("UPDATE productvariant SET stock = 1 WHERE id = ?", [deep.id]);

    const page = await buyer.get(GUEST_CHECKOUT);
    check(
      "checkout refuses a cart whose stock fell",
      page.text.includes("One or two things changed"),
      true,
    );
    check(
      "and offers no form to submit",
      Boolean(findForm(page.body, ['name="customerName"'])),
      false,
    );

    // The form from before is still in the buyer's hands, so the gate has to
    // hold on the server too -- and it does, in placeOrder(). The re-render
    // shows the same panel rather than the refusal message, because the form
    // it would print in is no longer on the page.
    const before = await orderCount();
    const forced = await buyer.submit(GUEST_CHECKOUT, checkoutForm, DETAILS);
    check("replaying the form does not redirect to an order", forced.location, null);
    check("and the gate holds on the server, not just in the UI", await orderCount(), before);
    check("and the last unit is still in stock", await stockOf(deep.id), 1);

    await db.query("UPDATE productvariant SET stock = ? WHERE id = ?", [
      deepStock - 2,
      deep.id,
    ]);
    await db.query(
      "DELETE FROM cartitem WHERE cartId = (SELECT id FROM cart WHERE token = ?)",
      [buyer.cookie("cart_token")],
    );
  }

  // --- buying the last one actually sells the product out
  {
    const [tiny] = await db.query(
      `SELECT v.id, v.stock, v.sku, v.priceMinor, v.lowStockAt, p.slug, p.name, p.id AS productId
       FROM product p JOIN productvariant v ON v.productId = p.id
       WHERE p.status = 'PUBLISHED' AND v.isActive = 1 AND v.compareAtMinor IS NULL
         AND v.stock BETWEEN 1 AND 6
         AND (SELECT COUNT(*) FROM productvariant x WHERE x.productId = p.id) = 1
       ORDER BY v.stock ASC LIMIT 1`,
    );
    check("found a single-variant product to sell out", Boolean(tiny), true);

    const tinyStock = Number(tiny.stock);
    const lastBuyer = visitor();
    await addToCart(lastBuyer, tiny, tinyStock);
    const page = await lastBuyer.get(GUEST_CHECKOUT);
    const form = findForm(page.body, ['name="customerName"']);
    const placed = await lastBuyer.submit(GUEST_CHECKOUT, form, DETAILS);
    check("the last units can be bought", placed.status, 303);
    const lastNumber = (placed.location ?? "").replace("/order/", "");

    check("stock reaches zero", await stockOf(tiny.id), 0);
    const [rolled] = await db.query(
      "SELECT totalStock FROM product WHERE id = ?",
      [tiny.productId],
    );
    check("and the rollup the listings read follows it", Number(rolled.totalStock), 0);

    // The product page is a cached read; this only works because the order
    // invalidated its tag.
    const pdp = await lastBuyer.get(`/products/${tiny.slug}`);
    check("the product page now says sold out", pdp.text.includes("Sold out"), true);
    check(
      "and offers no way to add it",
      Boolean(findForm(pdp.body, ['name="variantId"'])),
      false,
    );

    // Restock through the real admin form, so the cache is invalidated the way
    // it would be in use rather than left stale behind the harness.
    const admin = await adminVisitor();
    const editor = await admin.get(`/admin/products/${tiny.productId}`);
    const variantForm = findForm(editor.body, ['name="variantId"']);
    check("the admin can edit the variant", Boolean(variantForm), true);
    await admin.submit(`/admin/products/${tiny.productId}`, variantForm, {
      [`sku-${tiny.id}`]: tiny.sku,
      [`price-${tiny.id}`]: (Number(tiny.priceMinor) / 100).toFixed(2),
      [`compareAt-${tiny.id}`]: "",
      [`stock-${tiny.id}`]: String(tinyStock),
      [`lowStockAt-${tiny.id}`]: String(Number(tiny.lowStockAt)),
      [`isActive-${tiny.id}`]: "on",
    });
    check("restocking puts it back", await stockOf(tiny.id), tinyStock);

    const back = await lastBuyer.get(`/products/${tiny.slug}`);
    check(
      "and the product page can be bought from again",
      Boolean(findForm(back.body, ['name="variantId"'])),
      true,
    );

    await db.query("DELETE FROM `order` WHERE number = ?", [lastNumber]);
    await db.query("DELETE FROM cart WHERE token = ?", [
      lastBuyer.cookie("cart_token"),
    ]);
  }

  // --- cleanup: the orders and carts this section created, and the stock
  await db.query("DELETE FROM `order` WHERE number = ?", [orderNumber]);
  await db.query("DELETE FROM cart WHERE token = ?", [buyer.cookie("cart_token")]);
  await db.query("UPDATE productvariant SET stock = ? WHERE id = ?", [
    deepStock,
    deep.id,
  ]);
  await resyncRollupFor(deep.id);
  check("no test orders are left behind", await orderCount(), Number(ordersBefore));
  check(
    "no order items either",
    Number((await db.query("SELECT COUNT(*) n FROM orderitem"))[0].n),
    Number(itemsBefore),
  );
  check("stock is back where it started", await stockOf(deep.id), deepStock);
}

// ------------------------------ 14. inventory flags and the order limits
console.log("\n14. inventory flags and order limits");
{
  const DETAILS = {
    customerName: "E2E Limits",
    email: "e2e-limits@example.com",
    phone: "+1 555 0177",
    address1: "14 Ceiling Road",
    address2: "",
    city: "Probeton",
    state: "PB",
    postalCode: "99014",
    country: "Testland",
    notes: "",
  };

  const admin = await adminVisitor();

  const stockOf = async (id) =>
    Number(
      (await db.query("SELECT stock FROM productvariant WHERE id = ?", [id]))[0]
        .stock,
    );
  const productRow = async (id) =>
    (
      await db.query(
        `SELECT id, name, slug, shortDesc, description, status,
                seoTitle, seoDesc, isFeatured, trackInventory, maxPerOrder
           FROM product WHERE id = ?`,
        [id],
      )
    )[0];
  const orderCount = async () =>
    Number((await db.query("SELECT COUNT(*) n FROM `order`"))[0].n);
  const cartQty = async (token) =>
    Number(
      (
        await db.query(
          `SELECT COALESCE(SUM(i.qty), 0) q FROM cartitem i
             JOIN cart c ON c.id = i.cartId WHERE c.token = ?`,
          [token],
        )
      )[0].q,
    );
  const emptyCart = async (token) =>
    db.query(
      "DELETE FROM cartitem WHERE cartId = (SELECT id FROM cart WHERE token = ?)",
      [token],
    );

  const setLimit = async (key, value) =>
    db.query("UPDATE setting SET value = ? WHERE `key` = ?", [
      String(value),
      `limits.${key}`,
    ]);

  const seededLimits = Object.fromEntries(
    (
      await db.query("SELECT `key`, value FROM setting WHERE `key` LIKE 'limits.%'")
    ).map((row) => [row.key, row.value]),
  );
  check(
    "the store has its three order limits configured",
    [
      Number(JSON.parse(seededLimits["limits.maxUnitsPerLine"])),
      Number(JSON.parse(seededLimits["limits.maxUnitsPerOrder"])),
      Number(JSON.parse(seededLimits["limits.maxOrderTotalMinor"])),
    ],
    [20, 50, 0],
  );

  const [{ value: flatRaw }] = await db.query(
    "SELECT value FROM setting WHERE `key` = 'shipping.flatMinor'",
  );
  const [{ value: freeRaw }] = await db.query(
    "SELECT value FROM setting WHERE `key` = 'shipping.freeThresholdMinor'",
  );
  const flatShipping = Number(JSON.parse(flatRaw));
  const freeOver = Number(JSON.parse(freeRaw));
  const shippingFor = (subtotal) =>
    subtotal <= 0 ? 0 : subtotal >= freeOver ? 0 : flatShipping;

  /**
   * Saves the product details form with some fields changed and every other
   * one put back exactly as the database has it.
   *
   * The form's description is a <textarea> and its status and category are
   * <select>s, none of which formFields() can see -- so a naive replay would
   * blank the description and uncategorise the product. Going through the real
   * form is the point: it is what invalidates the product's cache tag, and
   * without that the storefront would keep serving the old flags.
   */
  async function saveProductDetails(row, changes) {
    const page = await admin.get(`/admin/products/${row.id}`);
    const form = findForm(page.body, ['name="seoTitle"']);
    if (!form) throw new Error("no product details form");
    return admin.submit(`/admin/products/${row.id}`, form, {
      name: row.name,
      slug: row.slug,
      shortDesc: row.shortDesc ?? "",
      description: row.description ?? "",
      status: row.status,
      categoryId: await mainCategoryId(row.id),
      seoTitle: row.seoTitle ?? "",
      seoDesc: row.seoDesc ?? "",
      isFeatured: Number(row.isFeatured) === 1 ? "on" : "",
      trackInventory: Number(row.trackInventory) === 1 ? "on" : "",
      maxPerOrder: String(row.maxPerOrder),
      ...changes,
    });
  }

  /** Sets one variant's stock through the admin's own variant form. */
  async function saveVariantStock(variant, stock) {
    const page = await admin.get(`/admin/products/${variant.productId}`);
    const form = findForm(page.body, ['name="variantId"']);
    if (!form) throw new Error("no variants form");
    return admin.submit(`/admin/products/${variant.productId}`, form, {
      [`sku-${variant.vid}`]: variant.sku,
      [`price-${variant.vid}`]: (Number(variant.priceMinor) / 100).toFixed(2),
      [`compareAt-${variant.vid}`]:
        variant.compareAtMinor === null
          ? ""
          : (Number(variant.compareAtMinor) / 100).toFixed(2),
      [`stock-${variant.vid}`]: String(stock),
      [`lowStockAt-${variant.vid}`]: String(Number(variant.lowStockAt)),
      [`isActive-${variant.vid}`]: "on",
    });
  }

  /** Puts `qty` of a variant in a visitor's cart through the real PDP form. */
  async function addToCart(who, variant, qty) {
    const path = `/products/${variant.slug}?v=${variant.vid}`;
    const pdp = await who.get(path);
    const form = findForm(pdp.body, [`name="variantId" value="${variant.vid}"`]);
    if (!form) throw new Error(`no add-to-cart form for ${variant.slug}`);
    return who.submit(path, form, { qty });
  }

  const SINGLE_VARIANT = `
    SELECT p.id, p.slug, p.name, v.id AS vid, v.sku, v.stock, v.priceMinor,
           v.compareAtMinor, v.lowStockAt, v.productId
      FROM product p JOIN productvariant v ON v.productId = p.id
     WHERE p.status = 'PUBLISHED' AND v.isActive = 1 AND p.trackInventory = 1
       AND (SELECT COUNT(*) FROM productvariant x WHERE x.productId = p.id) = 1`;

  // --- a per-product maximum, set through the admin form
  {
    const [capped] = await db.query(
      `${SINGLE_VARIANT} AND v.stock >= 5 ORDER BY v.stock ASC LIMIT 1`,
    );
    check("found a product to put a per-order cap on", Boolean(capped), true);

    const before = await productRow(capped.id);
    await saveProductDetails(before, { maxPerOrder: "2" });
    const after = await productRow(capped.id);
    check("the admin can cap a product per order", Number(after.maxPerOrder), 2);
    check(
      "and saving the cap leaves the rest of the product alone",
      [
        after.name,
        after.description,
        await mainCategoryId(after.id),
        after.status,
      ],
      [
        before.name,
        before.description,
        await mainCategoryId(before.id),
        before.status,
      ],
    );

    const shopper = visitor();
    const path = `/products/${capped.slug}?v=${capped.vid}`;
    const pdp = await shopper.get(path);
    const qtyInput = pdp.raw.match(/<input[^>]*name="qty"[^>]*>/)?.[0] ?? "";
    check("the quantity field offers only the cap", /max="2"/.test(qtyInput), true);

    await addToCart(shopper, capped, 5);
    const token = shopper.cookie("cart_token");
    check("asking for five puts two in the cart", await cartQty(token), 2);

    const cart = await shopper.get("/cart");
    const [line] = await db.query(
      `SELECT i.id FROM cartitem i JOIN cart c ON c.id = i.cartId WHERE c.token = ?`,
      [token],
    );
    const qtyForm = findForm(cart.body, [`id="qty-${line.id}"`]);
    const raised = await shopper.submit("/cart", qtyForm, { qty: 4 });
    check("and the cart will not go above it either", await cartQty(token), 2);
    check(
      "it says whose rule that is",
      raised.text.includes("2 of this item is the most one order may have"),
      true,
    );
    check(
      "a capped-but-legal cart can still be checked out",
      cart.text.includes("Checkout"),
      true,
    );

    await saveProductDetails(before, {});
    check(
      "the cap comes off again",
      Number((await productRow(capped.id)).maxPerOrder),
      0,
    );
    await emptyCart(token);
  }

  // --- a product filed under two categories is listed under both
  {
    // Done through the admin form rather than an INSERT, because the thing
    // worth testing is the whole path: the form saves memberships, the save
    // invalidates the category pages, and both pages then agree with the
    // database. A direct row insert would leave the cached pages stale and
    // prove nothing about the feature.
    const [subject] = await db.query(
      `SELECT p.id, p.name, p.slug, p.shortDesc, p.description, p.status,
              p.seoTitle, p.seoDesc, p.isFeatured, p.trackInventory,
              p.maxPerOrder
         FROM product p
         JOIN productcategory pc ON pc.productId = p.id AND pc.position = 0
        WHERE p.status = 'PUBLISHED'
        LIMIT 1`,
    );
    check("found a published product to file twice", Boolean(subject), true);

    const homeId = await mainCategoryId(subject.id);
    const [home] = await db.query(
      "SELECT slug, name FROM category WHERE id = ?",
      [homeId],
    );
    const [guest] = await db.query(
      `SELECT c.id, c.slug, c.name FROM category c
        WHERE c.isActive = 1 AND c.id <> ?
          AND NOT EXISTS (
            SELECT 1 FROM productcategory pc
             WHERE pc.categoryId = c.id AND pc.productId = ?
          )
        ORDER BY c.position LIMIT 1`,
      [homeId, subject.id],
    );
    check("and a second category to add it to", Boolean(guest), true);

    const listed = async (slug) =>
      productSlugs((await get(`/category/${slug}`)).body).includes(
        subject.slug,
      );
    const countOn = async (slug) => {
      const [row] = await db.query(
        `SELECT COUNT(*) n FROM product p
           JOIN productcategory pc ON pc.productId = p.id
           JOIN category c ON c.id = pc.categoryId
          WHERE c.slug = ? AND p.status = 'PUBLISHED'`,
        [slug],
      );
      return Number(row.n);
    };

    check("it starts out absent from the second category", await listed(guest.slug), false);
    const guestCountBefore = await countOn(guest.slug);

    await saveProductDetails(subject, {
      categoryId: homeId,
      extraCategoryIds: [guest.id],
    });

    check("the second category now lists it", await listed(guest.slug), true);
    check(
      "and its own category still does",
      await listed(home.slug),
      true,
    );
    check(
      "the second category's count went up by one",
      await countOn(guest.slug),
      guestCountBefore + 1,
    );
    const guestPage = await get(`/category/${guest.slug}`);
    check(
      "and the page prints that count",
      visibleText(guestPage.body).includes(`${guestCountBefore + 1} product`),
      true,
    );

    // The breadcrumb can only name one category, so the page carries the
    // others itself -- otherwise the second category page is a route into a
    // product that never admits to being in it.
    const detail = await get(`/products/${subject.slug}`);
    check(
      "the product page links both of its categories",
      detail.body.includes(`/category/${guest.slug}`) &&
        detail.body.includes(`/category/${home.slug}`),
      true,
    );

    await saveProductDetails(subject, {
      categoryId: homeId,
      extraCategoryIds: [],
    });
    check("taking it out again clears the second page", await listed(guest.slug), false);
    check("while its own category keeps it", await listed(home.slug), true);
    check(
      "and that count is back where it started",
      await countOn(guest.slug),
      guestCountBefore,
    );
  }

  // --- a made-to-order product never sells out
  let madeToOrderNumber;
  {
    const [made] = await db.query(
      `${SINGLE_VARIANT} AND v.stock BETWEEN 2 AND 20 ORDER BY v.stock ASC LIMIT 1`,
    );
    check("found a product to make to order", Boolean(made), true);
    const madeStock = Number(made.stock);
    const row = await productRow(made.id);

    // Sell it out for real first, so "not sold out" afterwards means the flag
    // did it rather than the stock.
    await saveVariantStock(made, 0);
    check("its stock is at zero", await stockOf(made.vid), 0);
    const buyer = visitor();
    const soldOut = await buyer.get(`/products/${made.slug}`);
    check(
      "so the product page says so",
      soldOut.text.includes("Every option is out of stock"),
      true,
    );

    await saveProductDetails(row, { trackInventory: "" });
    check(
      "the admin can turn inventory tracking off",
      Number((await productRow(made.id)).trackInventory),
      0,
    );

    const path = `/products/${made.slug}?v=${made.vid}`;
    const pdp = await buyer.get(path);
    check(
      "the page stops saying it is out of stock",
      pdp.text.includes("Every option is out of stock"),
      false,
    );
    check("and says it is made to order", pdp.text.includes("Made to order"), true);
    check(
      "it can be bought at a stock of zero",
      Boolean(findForm(pdp.body, [`name="variantId" value="${made.vid}"`])),
      true,
    );

    const listed = await buyer.get(
      `/products?in-stock=1&q=${encodeURIComponent(made.name)}`,
    );
    check(
      "the in-stock filter keeps listing it",
      productSlugs(listed.body).includes(made.slug),
      true,
    );

    await addToCart(buyer, made, 3);
    const token = buyer.cookie("cart_token");
    check("three go into the cart", await cartQty(token), 3);
    const cart = await buyer.get("/cart");
    check(
      "with nothing wrong with the line",
      cart.text.includes("Out of stock, so it is not in your total"),
      false,
    );

    const checkout = await buyer.get(GUEST_CHECKOUT);
    const form = findForm(checkout.body, ['name="customerName"']);
    check("checkout offers the form", Boolean(form), true);
    const placed = await buyer.submit(GUEST_CHECKOUT, form, DETAILS);
    check("the order is placed", placed.status, 303);
    madeToOrderNumber = (placed.location ?? "").replace("/order/", "");

    check("and nothing is taken from stock", await stockOf(made.vid), 0);
    const [order] = await db.query("SELECT id FROM `order` WHERE number = ?", [
      madeToOrderNumber,
    ]);
    const items = await db.query("SELECT qty FROM orderitem WHERE orderId = ?", [
      order.id,
    ]);
    check("the order still holds all three", Number(items[0].qty), 3);

    // Cancelling an untracked line has nothing to put back, and must not
    // invent stock the shop does not have.
    const detail = await admin.get(`/admin/orders/${madeToOrderNumber}`);
    const cancelForm = findForm(detail.body, ['name="next"']);
    check("the admin page offers the order's moves", Boolean(cancelForm), true);
    await admin.submit(`/admin/orders/${madeToOrderNumber}`, cancelForm, {
      next: "CANCELLED",
    });
    const [cancelled] = await db.query(
      "SELECT status FROM `order` WHERE number = ?",
      [madeToOrderNumber],
    );
    check("cancelling works", cancelled.status, "CANCELLED");
    check("and restocks nothing it never took", await stockOf(made.vid), 0);

    await saveProductDetails(row, {});
    check(
      "tracking goes back on",
      Number((await productRow(made.id)).trackInventory),
      1,
    );
    await saveVariantStock(made, madeStock);
    check("and the stock is restored", await stockOf(made.vid), madeStock);

    await db.query("DELETE FROM `order` WHERE number = ?", [madeToOrderNumber]);
    await emptyCart(token);
  }

  // --- the store-wide ceiling on units in one order
  {
    const variants = await db.query(
      `SELECT p.slug, v.id AS vid FROM product p
         JOIN productvariant v ON v.productId = p.id
        WHERE p.status = 'PUBLISHED' AND v.isActive = 1 AND v.stock >= 20
        ORDER BY v.stock DESC LIMIT 3`,
    );
    check("found three deep-stocked variants", variants.length, 3);

    // Raise the ceiling, fill a basket that only fits under it, then lower it
    // again: the limits are read live precisely so this takes effect at once.
    await setLimit("maxUnitsPerOrder", 60);
    const bulk = visitor();
    for (const variant of variants) await addToCart(bulk, variant, 20);
    const token = bulk.cookie("cart_token");
    check("sixty units fit while sixty are allowed", await cartQty(token), 60);

    const allowed = await bulk.get(GUEST_CHECKOUT);
    const form = findForm(allowed.body, ['name="customerName"']);
    check("and checkout offers the form", Boolean(form), true);

    await setLimit("maxUnitsPerOrder", 50);
    const refused = await bulk.get(GUEST_CHECKOUT);
    check(
      "lowering the ceiling closes checkout on the next request",
      refused.text.includes("This order is over the limit"),
      true,
    );
    check(
      "and offers no form",
      Boolean(findForm(refused.body, ['name="customerName"'])),
      false,
    );
    const cartPage = await bulk.get("/cart");
    check(
      "the cart says what to do about it",
      cartPage.text.includes("One order can hold 50 items"),
      true,
    );

    const before = await orderCount();
    const forced = await bulk.submit(GUEST_CHECKOUT, form, DETAILS);
    check("a form captured while it was legal buys nothing", forced.location, null);
    check("and no order is created", await orderCount(), before);

    await emptyCart(token);

    // The cart refuses to grow past the ceiling in the first place.
    const careful = visitor();
    await addToCart(careful, variants[0], 20);
    await addToCart(careful, variants[1], 20);
    const third = await addToCart(careful, variants[2], 20);
    check(
      "adding a third twenty is refused",
      await cartQty(careful.cookie("cart_token")),
      40,
    );
    check(
      "with the ceiling as the reason",
      third.text.includes("One order can hold 50 items"),
      true,
    );
    await emptyCart(careful.cookie("cart_token"));
  }

  // --- the cash-on-delivery ceiling on an order's value
  {
    const [one] = await db.query(
      `${SINGLE_VARIANT} AND v.stock >= 2 ORDER BY v.priceMinor DESC LIMIT 1`,
    );
    const shopper = visitor();
    await addToCart(shopper, one, 1);
    const token = shopper.cookie("cart_token");
    check("one expensive thing is in the cart", await cartQty(token), 1);

    const subtotal = Number(one.priceMinor);
    const total = subtotal + shippingFor(subtotal);
    await setLimit("maxOrderTotalMinor", total - 1);

    const page = await shopper.get(GUEST_CHECKOUT);
    check(
      "an order over the cash ceiling cannot be checked out",
      page.text.includes("above the limit we can send cash on delivery"),
      true,
    );
    check(
      "no form is offered for it",
      Boolean(findForm(page.body, ['name="customerName"'])),
      false,
    );

    await setLimit("maxOrderTotalMinor", 0);
    const reopened = await shopper.get(GUEST_CHECKOUT);
    check(
      "turning the ceiling off reopens checkout",
      Boolean(findForm(reopened.body, ['name="customerName"'])),
      true,
    );
    await emptyCart(token);
  }

  // --- cleanup: the limits back exactly as seeded, and nothing left behind
  for (const [key, value] of Object.entries(seededLimits)) {
    await db.query("UPDATE setting SET value = ? WHERE `key` = ?", [value, key]);
  }
  const limitsNow = await db.query(
    "SELECT `key`, value FROM setting WHERE `key` LIKE 'limits.%' ORDER BY `key`",
  );
  check(
    "the order limits are back as seeded",
    limitsNow.map((row) => `${row.key}=${row.value}`),
    Object.entries(seededLimits)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${value}`),
  );
  check(
    "no product is left made-to-order or capped",
    Number(
      (
        await db.query(
          "SELECT COUNT(*) n FROM product WHERE trackInventory = 0 OR maxPerOrder <> 0",
        )
      )[0].n,
    ),
    0,
  );
}

// ------------------------------------------- 15. what the crawlers are told

console.log("\n15. what the crawlers are told");
{
  /** Every JSON-LD node on a page, in document order. */
  const jsonLdAll = (html) =>
    (
      html.match(
        /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
      ) ?? []
    )
      .map((script) => {
        try {
          return JSON.parse(
            script
              .replace(/^<script type="application\/ld\+json">/, "")
              .replace(/<\/script>$/, ""),
          );
        } catch {
          return null;
        }
      });
  const nodeOfType = (html, type) =>
    jsonLdAll(html).find((node) => node?.["@type"] === type) ?? null;

  /**
   * Every absolute URL the markup publishes is built from SITE_URL, which is
   * the deployed origin -- not from whatever host this harness happens to be
   * probing. A production build checked on :3100 still, correctly, canonicals
   * to the real site, so the expectation has to come from the same place the
   * app reads it.
   */
  const SITE = (process.env.SITE_URL ?? BASE).replace(/\/+$/, "");

  // --- robots.txt
  {
    const robots = await get("/robots.txt");
    check("robots.txt is served", robots.status, 200);
    check(
      "it still keeps crawlers out of the admin and the receipts",
      ["/admin", "/cart", "/checkout", "/order/"].every((path) =>
        robots.raw.includes(`Disallow: ${path}`),
      ),
      true,
    );
    check(
      "it names the AI crawlers separately from everything else",
      ["GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended"].every(
        (agent) => robots.raw.includes(`User-Agent: ${agent}`),
      ),
      true,
    );
    check(
      "and it advertises the sitemap",
      robots.raw.includes("/sitemap.xml"),
      true,
    );
    check(
      "the filtered catalogue is NOT blocked here -- it carries noindex instead",
      robots.raw.includes("Disallow: /products"),
      false,
    );
  }

  // --- sitemap.xml
  {
    const sitemap = await get("/sitemap.xml");
    check("the sitemap is served", sitemap.status, 200);
    check(
      "it lists every published product",
      (sitemap.raw.match(/<loc>[^<]*\/products\/[^<]*<\/loc>/g) ?? []).length,
      published,
    );
    check("and the sale page", sitemap.raw.includes("/sale</loc>"), true);
    check(
      "every URL carries a lastmod",
      (sitemap.raw.match(/<url>/g) ?? []).length ===
        (sitemap.raw.match(/<lastmod>/g) ?? []).length,
      true,
    );
    check(
      "and a product with an image carries it, for image search",
      sitemap.raw.includes("<image:loc>"),
      true,
    );
    const draft = await db.query(
      "SELECT slug FROM product WHERE status <> 'PUBLISHED' LIMIT 1",
    );
    if (draft.length > 0) {
      check(
        "a draft product is not in the sitemap",
        sitemap.raw.includes(`/products/${draft[0].slug}<`),
        false,
      );
    }
  }

  // --- llms.txt
  {
    const llms = await get("/llms.txt");
    check("llms.txt is served", llms.status, 200);
    check(
      "it opens with the shop and says how it is paid",
      llms.raw.startsWith("# ") && llms.raw.includes("cash on delivery"),
      true,
    );
    check(
      "it links the catalogue and the order lookup",
      llms.raw.includes("/products)") && llms.raw.includes("/order/lookup)"),
      true,
    );
    const first = await db.query(
      "SELECT slug, name FROM product WHERE status = 'PUBLISHED' ORDER BY slug LIMIT 1",
    );
    check(
      "and every published product, by name and link",
      llms.raw.includes(`[${first[0].name}]`) &&
        llms.raw.includes(`/products/${first[0].slug})`),
      true,
    );
  }

  // --- the home page as an entity
  {
    const home = await get("/");
    const org = nodeOfType(home.raw, "OnlineStore");
    const site = nodeOfType(home.raw, "WebSite");
    const faq = nodeOfType(home.raw, "FAQPage");
    const [{ value: name }] = await db.query(
      "SELECT value FROM setting WHERE `key` = 'store.name'",
    );
    check("the home page describes the shop", org?.name, JSON.parse(name));
    check(
      "it says cash on delivery is how it is paid",
      org?.paymentAccepted,
      "Cash on delivery",
    );
    check("it describes the site", site?.["@type"], "WebSite");
    check(
      "and points the site's publisher at the same organization by id",
      site?.publisher?.["@id"],
      org?.["@id"],
    );
    check(
      "the home page asks and answers at least three questions",
      (faq?.mainEntity ?? []).length >= 3,
      true,
    );
    check(
      "the FAQ is in the HTML, not only in the markup",
      home.text.includes("How do I pay for my order?"),
      true,
    );
    check(
      "and it opens without JavaScript",
      home.raw.includes("<details"),
      true,
    );
  }

  // --- the catalogue: one indexable page per page of products
  {
    const bare = await get("/products");
    check(
      "the catalogue is canonical to itself",
      bare.raw.includes(`<link rel="canonical" href="${SITE}/products"/>`),
      true,
    );
    check(
      "it is indexable",
      /name="robots"[^>]*content="[^"]*noindex/.test(bare.raw),
      false,
    );
    check(
      "it links the categories as real links, not only as a dropdown",
      /<a[^>]*href="\/category\//.test(bare.raw),
      true,
    );

    const list = nodeOfType(bare.raw, "CollectionPage");
    check(
      "the grid is described as a list of products",
      list?.mainEntity?.["@type"],
      "ItemList",
    );
    check(
      "counted from the first product in the catalogue",
      list?.mainEntity?.itemListElement?.[0]?.position,
      1,
    );
    check(
      "with the whole catalogue's size, not the page's",
      Number(list?.mainEntity?.numberOfItems),
      published,
    );
    check(
      "and each entry is a product with a price",
      Boolean(
        list?.mainEntity?.itemListElement?.[0]?.item?.offers?.priceCurrency,
      ),
      true,
    );

    // Page two, if the catalogue has one.
    const pageSize = JSON.parse(
      (
        await db.query(
          "SELECT value FROM setting WHERE `key` = 'catalog.pageSize'",
        )
      )[0].value,
    );
    if (published > Number(pageSize)) {
      const second = await get("/products?page=2");
      check(
        "page two is canonical to itself, not back to page one",
        second.raw.includes(
          `<link rel="canonical" href="${SITE}/products?page=2"/>`,
        ),
        true,
      );
      check(
        "and links back to page one as its previous page",
        second.raw.includes(`<link rel="prev" href="${SITE}/products"/>`),
        true,
      );
      const secondList = nodeOfType(second.raw, "CollectionPage");
      check(
        "its positions continue the catalogue rather than restarting",
        secondList?.mainEntity?.itemListElement?.[0]?.position,
        Number(pageSize) + 1,
      );
    }

    // A sorted or searched view is the same products in a different order.
    const sorted = await get("/products?sort=name");
    check(
      "a sorted view is noindex",
      /name="robots"[^>]*content="[^"]*noindex/.test(sorted.raw),
      true,
    );
    check(
      "but still followed, so the products on it stay reachable",
      /name="robots"[^>]*content="[^"]*follow/.test(sorted.raw),
      true,
    );
    check(
      "and it is not described as a collection",
      nodeOfType(sorted.raw, "CollectionPage"),
      null,
    );
  }

  // --- a product page's trail and ratings
  {
    const rated = await db.query(
      `SELECT slug, ratingCount FROM product
        WHERE status = 'PUBLISHED' AND ratingCount > 0 LIMIT 1`,
    );
    if (rated.length > 0) {
      const page = await get(`/products/${rated[0].slug}`);
      const product = nodeOfType(page.raw, "Product");
      check(
        "a reviewed product publishes its real review count",
        Number(product?.aggregateRating?.reviewCount),
        Number(rated[0].ratingCount),
      );
      const crumbs = nodeOfType(page.raw, "BreadcrumbList");
      check(
        "its trail is described as well as drawn",
        crumbs?.itemListElement?.[0]?.name,
        "Home",
      );
      check(
        "and the drawn trail marks where the visitor is",
        page.raw.includes('aria-current="page"'),
        true,
      );
    }
  }
}

// ------------------------------------------------------------- 16. brands
console.log("\n16. brands on the storefront");
{
  const [brand] = await db.query(
    `SELECT b.slug, b.name, b.description, b.website, COUNT(p.id) n FROM brand b
     JOIN product p ON p.brandId = b.id AND p.status = 'PUBLISHED'
     WHERE b.isActive = 1 GROUP BY b.id ORDER BY n DESC LIMIT 1`,
  );
  check("the shop has a brand with products", Boolean(brand), true);

  // --- the brand's own page
  {
    const page = await get(`/brand/${brand.slug}`);
    check("brand page renders", page.status, 200);
    check("it names the brand", page.text.includes(brand.name), true);
    check(
      "and counts its products the way the database does",
      page.body.includes(`data-product-count="${Number(brand.n)}"`),
      true,
    );

    const mine = (
      await db.query(
        `SELECT p.slug FROM product p JOIN brand b ON b.id = p.brandId
         WHERE b.slug = ? AND p.status = 'PUBLISHED'`,
        [brand.slug],
      )
    ).map((row) => row.slug);
    const elsewhere = await db.query(
      `SELECT p.slug FROM product p LEFT JOIN brand b ON b.id = p.brandId
       WHERE p.status = 'PUBLISHED' AND (b.slug IS NULL OR b.slug <> ?)`,
      [brand.slug],
    );
    const shown = productSlugs(page.body);
    check(
      "only this brand's products are listed",
      shown.every((slug) => mine.includes(slug)),
      true,
    );
    check(
      "and another brand's are not",
      elsewhere.some((row) => shown.includes(row.slug)),
      false,
    );

    // An outbound link to somebody else's domain is not an endorsement.
    if (brand.website) {
      check(
        "an outbound brand link is nofollowed",
        /rel="nofollow noopener"/.test(page.raw),
        true,
      );
    }

    check(
      "the brand page is canonical to itself",
      page.raw.includes(`rel="canonical" href="`) &&
        page.raw.includes(`/brand/${brand.slug}"`),
      true,
    );

    await checkNotFound("unknown brand", "/brand/not-a-real-brand");
  }

  // --- the catalogue filter
  {
    const page = await get(`/products?brand=${brand.slug}`);
    check("the catalogue filters by brand", page.status, 200);

    const mine = (
      await db.query(
        `SELECT p.slug FROM product p JOIN brand b ON b.id = p.brandId
         WHERE b.slug = ? AND p.status = 'PUBLISHED'`,
        [brand.slug],
      )
    ).map((row) => row.slug);
    check(
      "showing only that brand",
      productSlugs(page.body).every((slug) => mine.includes(slug)),
      true,
    );
    // A filtered view of the catalogue is the same products in a narrower
    // set, so it must not compete with /products in an index.
    check(
      "and a filtered view stays out of the index",
      /name="robots"[^>]*content="[^"]*noindex/.test(page.raw),
      true,
    );

    const unfiltered = await get("/products");
    check(
      "the unfiltered catalogue offers the brand as a filter",
      unfiltered.body.includes(`<option value="${brand.slug}"`),
      true,
    );
    check(
      "and links the brand page, which a <select> alone would not",
      unfiltered.body.includes(`href="/brand/${brand.slug}"`),
      true,
    );
  }

  // --- a product carrying one
  {
    const [product] = await db.query(
      `SELECT p.slug, b.name, b.slug bslug FROM product p JOIN brand b ON b.id = p.brandId
       WHERE p.status = 'PUBLISHED' AND b.isActive = 1 LIMIT 1`,
    );
    const page = await get(`/products/${product.slug}`);
    check("a branded product names its brand", page.text.includes(product.name), true);
    check(
      "and links to the brand's page",
      page.body.includes(`href="/brand/${product.bslug}"`),
      true,
    );

    // The brand in the markup is the point of the whole feature for search:
    // "made by X, sold here" is a different claim from "sold by X".
    const ld = jsonLd(page.raw);
    check("the Product markup carries the brand", ld?.brand?.name, product.name);
  }

  // --- a product carrying none still renders
  {
    const [plain] = await db.query(
      `SELECT slug FROM product WHERE status = 'PUBLISHED' AND brandId IS NULL LIMIT 1`,
    );
    check("the catalogue has an unbranded product", Boolean(plain), true);

    const page = await get(`/products/${plain.slug}`);
    check("it still renders", page.status, 200);
    const ld = jsonLd(page.raw);
    const [{ value: storeName }] = await db.query(
      "SELECT value FROM setting WHERE `key` = 'store.name'",
    );
    // Not an omission: `brand` is a field Google checks for, and a shop
    // selling its own goods really is the brand.
    check(
      "and falls back to the shop's own name as the brand",
      ld?.brand?.name,
      JSON.parse(storeName),
    );
  }

  // --- a hidden brand is treated as no brand
  {
    /*
     * Hidden and shown again through the admin form rather than with SQL.
     * The storefront's brand reads are `use cache` functions, so a row
     * changed underneath them stays visible until the cacheLife lapses --
     * which is exactly the behaviour section 7 is about. Going through the
     * screen means updateTag() runs, as it would in life.
     *
     * An unchecked checkbox sends nothing, so an empty `isActive` is how the
     * replay says "off". Passing "on" is how it says the opposite.
     */
    const admin = await adminVisitor();
    const [brandRow] = await db.query(
      `SELECT b.id, b.slug FROM brand b JOIN product p ON p.brandId = b.id
       WHERE b.isActive = 1 AND p.status = 'PUBLISHED' LIMIT 1`,
    );
    const editPath = `/admin/brands/${brandRow.id}`;
    const editPage = await admin.get(editPath);
    const editForm = findForm(editPage.body, ['name="website"']);
    check("the admin can edit a brand", Boolean(editForm), true);

    try {
      await admin.submit(editPath, editForm, { isActive: "" });
      check(
        "hiding it is stored",
        Number(
          (
            await db.query("SELECT isActive FROM brand WHERE id = ?", [
              brandRow.id,
            ])
          )[0].isActive,
        ),
        0,
      );

      const page = await get(`/brand/${brandRow.slug}`);
      check(
        "a hidden brand's page is not found",
        [200, 404].includes(page.status) && page.body.includes("Not found"),
        true,
      );

      const filtered = await get(`/products?brand=${brandRow.slug}`);
      // The dangerous failure is the opposite one: a filter that matches
      // nothing must show nothing, not everything.
      check(
        "and filtering by it matches nothing rather than everything",
        productSlugs(filtered.body).length,
        0,
      );

      const [product] = await db.query(
        `SELECT slug FROM product WHERE brandId = ? AND status = 'PUBLISHED' LIMIT 1`,
        [brandRow.id],
      );
      const pdp = await get(`/products/${product.slug}`);
      // Its products stay on sale: taking a catalogue down with a checkbox
      // would be a startling amount of collateral.
      check("its products are still on sale", pdp.status, 200);
      check(
        "but no longer link to a page that is gone",
        pdp.body.includes(`href="/brand/${brandRow.slug}"`),
        false,
      );
    } finally {
      const back = await admin.get(editPath);
      const backForm = findForm(back.body, ['name="website"']);
      await admin.submit(editPath, backForm, { isActive: "on" });
    }

    check(
      "and showing it again puts it back",
      Number(
        (
          await db.query("SELECT isActive FROM brand WHERE id = ?", [
            brandRow.id,
          ])
        )[0].isActive,
      ),
      1,
    );
  }

  // --- the crawlers' copies
  {
    const sitemap = await get("/sitemap.xml");
    check(
      "the sitemap lists the brand page",
      sitemap.raw.includes(`/brand/${brand.slug}</loc>`),
      true,
    );

    const llms = await get("/llms.txt");
    check("llms.txt has a Brands section", llms.raw.includes("## Brands"), true);
    check(
      "naming the brand and its page",
      llms.raw.includes(`/brand/${brand.slug})`),
      true,
    );
  }
}

// ------------------------------------------------------ 17. member portal
console.log("\n17. the member portal");
{
  /**
   * One account, created and removed by this section.
   *
   * The email is fixed rather than random so a half-finished run leaves one
   * row to find rather than a pile, and it is deleted at both ends for the
   * same reason. Orders attached to it are deleted too -- an order with a
   * dangling customerId would survive as a ghost in /admin/customers.
   */
  const MEMBER = {
    email: "e2e-member@example.com",
    password: "probe-password-9",
    name: "E2E Member",
  };
  const OTHER = {
    email: "e2e-other@example.com",
    password: "probe-password-8",
    name: "E2E Other",
  };

  const wipeMembers = async () => {
    const rows = await db.query(
      "SELECT id FROM customer WHERE email IN (?, ?)",
      [MEMBER.email, OTHER.email],
    );
    for (const row of rows) {
      const orders = await db.query(
        "SELECT id FROM `order` WHERE customerId = ?",
        [row.id],
      );
      for (const order of orders) {
        await db.query("DELETE FROM orderevent WHERE orderId = ?", [order.id]);
        await db.query("DELETE FROM orderitem WHERE orderId = ?", [order.id]);
        await db.query("DELETE FROM `order` WHERE id = ?", [order.id]);
      }
      await db.query("DELETE FROM customer WHERE id = ?", [row.id]);
    }
  };
  await wipeMembers();

  const memberRow = async (email) =>
    (await db.query("SELECT * FROM customer WHERE email = ?", [email]))[0];

  // --- the portal is shut to a stranger
  {
    const stranger = visitor({ forwardedFor: "198.51.100.70" });
    for (const path of [
      "/account",
      "/account/orders",
      "/account/payments",
      "/account/profile",
    ]) {
      const page = await stranger.get(path);
      // The Proxy answers before any response starts, which is the only way
      // this works with scripting off -- see the note in src/proxy.ts.
      check(`${path} is closed to a visitor with no session`, page.status, 307);
      check(
        "sending them to the sign-in form",
        (page.location ?? "").endsWith("/account/login"),
        true,
      );
    }

    const login = await stranger.get("/account/login");
    check("the sign-in form itself is open", login.status, 200);
    check(
      "and is not indexed",
      /name="robots"[^>]*content="[^"]*noindex/.test(login.raw),
      true,
    );
    check(
      "it says an account was never needed to order",
      login.text.toLowerCase().includes("never needed an account"),
      true,
    );
  }

  // --- signing up
  const member = visitor({ forwardedFor: "198.51.100.71" });
  {
    const page = await member.get("/account/register");
    const form = findForm(page.body, ['name="password"', 'name="name"']);
    check("the sign-up form is offered", Boolean(form), true);

    const short = await member.submit("/account/register", form, {
      ...MEMBER,
      password: "short",
    });
    check("a short password is refused", short.location, null);
    check(
      "and says how long it has to be",
      short.text.includes("At least 8 characters"),
      true,
    );
    check("nothing is created", Boolean(await memberRow(MEMBER.email)), false);

    const made = await member.submit("/account/register", form, MEMBER);
    check("a good sign-up redirects", made.status, 303);
    check("into the portal", made.location, "/account");

    const row = await memberRow(MEMBER.email);
    check("the account is stored", Boolean(row), true);
    check("with the name typed in", row.name, MEMBER.name);
    check("the address lowercased", row.email, MEMBER.email);
    check("and the password hashed, never stored as typed", row.passwordHash.startsWith("$2"), true);
    check(
      "the raw password is nowhere in the row",
      JSON.stringify(row).includes(MEMBER.password),
      false,
    );
    check("it is open for business", Number(row.isActive), 1);
    check("and carries a session cookie", Boolean(member.cookie("member_session")), true);

    // The same address twice is refused, and -- this is the part that matters
    // -- refused without confirming that the address is already known. This
    // form used to name the cause, which made it an account-existence oracle
    // for anybody holding a list of addresses: every other refusal in the shop
    // is deliberately vague, and this was the one that answered. The sentence
    // sends the person to the sign-in form either way, which is where they
    // need to be if the address really is theirs.
    const again = visitor({ forwardedFor: "198.51.100.72" });
    const page2 = await again.get("/account/register");
    const form2 = findForm(page2.body, ['name="password"', 'name="name"']);
    const clash = await again.submit("/account/register", form2, MEMBER);
    check("a second account on the same address is refused", clash.location, null);
    // A 500 would also satisfy the vagueness check below, since an error page
    // names no cause either -- so the status is asserted outright. This is
    // exactly how the duplicate-insert guard was caught reading the wrong
    // field off the P2002: see isDuplicateEmail() in lib/members.ts.
    check("with a page, not a server error", clash.status, 200);
    check(
      "and points at signing in instead",
      clash.text.includes("sign in instead"),
      true,
    );
    check(
      "without confirming the address is already registered",
      /already an account with that address|already registered|address is taken/i.test(
        clash.text,
      ),
      false,
    );
    check(
      "no duplicate row",
      Number(
        (
          await db.query("SELECT COUNT(*) n FROM customer WHERE email = ?", [
            MEMBER.email,
          ])
        )[0].n,
      ),
      1,
    );
  }

  // --- the portal, empty
  {
    const page = await member.get("/account");
    check("the portal opens", page.status, 200);
    check("greeting them by their first name", page.text.includes("Hello, E2E"), true);
    check("it says there is nothing yet", page.text.includes("Nothing here yet"), true);
    check(
      "and is not indexed",
      /name="robots"[^>]*content="[^"]*noindex/.test(page.raw),
      true,
    );
    check(
      "the account tabs are offered",
      ["/account/orders", "/account/payments", "/account/profile"].every(
        (href) => page.body.includes(`href="${href}"`),
      ),
      true,
    );
  }

  // --- saving details, which the checkout then fills in
  const PROFILE = {
    name: "E2E Member",
    phone: "+1 555 0142",
    address1: "4 Portal Row",
    address2: "Flat B",
    city: "Memberton",
    state: "MB",
    postalCode: "77011",
    country: "Testland",
  };
  {
    const page = await member.get("/account/profile");
    check("the details form is offered", page.status, 200);
    check("telling them which address they sign in with", page.text.includes(MEMBER.email), true);

    const form = findForm(page.body, ['name="address1"']);
    const saved = await member.submit("/account/profile", form, PROFILE);
    check("saving the details works", saved.text.includes("Your details are saved"), true);

    const row = await memberRow(MEMBER.email);
    check("the phone is stored", row.phone, PROFILE.phone);
    check("the street", row.address1, PROFILE.address1);
    check("the city", row.city, PROFILE.city);
    check("and the country", row.country, PROFILE.country);
    // The email is not on the form: changing the address an account signs in
    // with is account recovery, and there is no verification mail to do it
    // with. See updateMemberProfile().
    check("the form cannot change the sign-in address", form.includes('name="email"'), false);
  }

  // --- an order placed while signed in belongs to the account
  let memberOrder;
  {
    const [variant] = await db.query(
      `SELECT v.id, v.priceMinor, p.slug FROM product p
       JOIN productvariant v ON v.productId = p.id
       WHERE p.status = 'PUBLISHED' AND v.isActive = 1 AND v.stock >= 4
       ORDER BY v.stock DESC LIMIT 1`,
    );

    const pdp = await member.get(`/products/${variant.slug}?v=${variant.id}`);
    const addForm = findForm(pdp.body, [`name="variantId" value="${variant.id}"`]);
    await member.submit(`/products/${variant.slug}?v=${variant.id}`, addForm, {
      qty: 1,
    });

    const checkout = await member.get("/checkout");
    check("the checkout knows who is signed in", checkout.text.includes(MEMBER.email), true);
    check(
      "and prefills the saved address",
      checkout.raw.includes(`value="${PROFILE.address1}"`),
      true,
    );
    check(
      "including the saved country over the shop's own",
      checkout.raw.includes(`value="${PROFILE.country}"`),
      true,
    );

    const form = findForm(checkout.body, ['name="customerName"']);
    const placed = await member.submit("/checkout", form, {
      customerName: PROFILE.name,
      email: MEMBER.email,
      phone: PROFILE.phone,
      address1: PROFILE.address1,
      address2: PROFILE.address2,
      city: PROFILE.city,
      state: PROFILE.state,
      postalCode: PROFILE.postalCode,
      country: PROFILE.country,
      notes: "",
    });
    check("the order is placed", placed.status, 303);
    memberOrder = (placed.location ?? "").replace("/order/", "");

    const [order] = await db.query("SELECT * FROM `order` WHERE number = ?", [
      memberOrder,
    ]);
    const row = await memberRow(MEMBER.email);
    check("and is attached to the account", order.customerId, row.id);
    // The delivery details are a snapshot on the order, not a read-through:
    // the parcel goes where the order said, whatever the account says later.
    check("with the address it was placed with", order.address1, PROFILE.address1);
  }

  // --- it shows up in the portal
  {
    const page = await member.get("/account/orders");
    check("the orders tab lists it", page.body.includes(memberOrder), true);
    check(
      "linking to its own page",
      page.body.includes(`href="/account/orders/${memberOrder}"`),
      true,
    );

    const detail = await member.get(`/account/orders/${memberOrder}`);
    check("the order page renders", detail.status, 200);
    check("showing the order number", detail.body.includes(memberOrder), true);
    check("where it has got to", detail.text.includes("Order placed"), true);
    check("and what is due on delivery", detail.text.includes("Due on delivery"), true);

    const overview = await member.get("/account");
    check("the overview stops saying it is empty", overview.text.includes("Nothing here yet"), false);
    check("and calls it an order in progress", overview.text.includes("order in progress"), true);
  }

  // --- payments, which for cash on delivery is each order's own state
  {
    const [order] = await db.query(
      "SELECT totalMinor FROM `order` WHERE number = ?",
      [memberOrder],
    );
    const settingRows = await db.query(
      "SELECT `key`, value FROM setting WHERE `key` IN ('store.currency','store.locale')",
    );
    const setting = Object.fromEntries(
      settingRows.map((row) => [row.key, JSON.parse(row.value)]),
    );
    const fmt = (minor) =>
      new Intl.NumberFormat(setting["store.locale"], {
        style: "currency",
        currency: setting["store.currency"],
        minimumFractionDigits: 2,
      }).format(minor / 100);

    const page = await member.get("/account/payments");
    check("the payments tab renders", page.status, 200);
    check("listing the order", page.body.includes(memberOrder), true);
    check(
      "with the whole total still to pay",
      page.text.includes(fmt(Number(order.totalMinor))),
      true,
    );
    check("it says it is unpaid", page.text.includes("Unpaid"), true);
    check(
      "and that no card details are ever taken",
      page.text.toLowerCase().includes("no card details"),
      true,
    );
  }

  // --- somebody else's order is not somebody else's to read
  {
    const other = visitor({ forwardedFor: "198.51.100.73" });
    const page = await other.get("/account/register");
    const form = findForm(page.body, ['name="password"', 'name="name"']);
    await other.submit("/account/register", form, OTHER);

    const stolen = await other.get(`/account/orders/${memberOrder}`);
    check("another member cannot open it", stolen.status, 200);
    check(
      "and is told nothing about whether it exists",
      stolen.text.includes("cannot show that order here"),
      true,
    );
    check("the order itself is not in the page", stolen.body.includes(PROFILE.address1), false);

    const theirs = await other.get("/account/orders");
    check("their own list does not contain it", theirs.body.includes(memberOrder), false);
  }

  // --- tracking, typed in by an admin, read by the customer
  {
    const admin = await adminVisitor();
    const page = await admin.get(`/admin/orders/${memberOrder}`);
    const form = findForm(page.body, ['name="trackingNumber"']);
    check("the admin can record tracking", Boolean(form), true);

    const bad = await admin.submit(`/admin/orders/${memberOrder}`, form, {
      trackingCarrier: "Probe Courier",
      trackingNumber: "PC-12345",
      trackingUrl: "javascript:alert(1)",
    });
    // The URL is rendered as a link on a page the customer reads, so a
    // scheme that is not http(s) is refused rather than quietly dropped.
    check("a script URL is refused", bad.text.includes("starting http://"), true);
    const [unchanged] = await db.query(
      "SELECT trackingNumber FROM `order` WHERE number = ?",
      [memberOrder],
    );
    check("and nothing is saved", unchanged.trackingNumber, null);

    const saved = await admin.submit(`/admin/orders/${memberOrder}`, form, {
      trackingCarrier: "Probe Courier",
      trackingNumber: "PC-12345",
      trackingUrl: "https://example.com/track/PC-12345",
    });
    check("good details are saved", saved.text.includes("Tracking details saved"), true);

    const [order] = await db.query(
      "SELECT trackingCarrier, trackingNumber, trackingUrl FROM `order` WHERE number = ?",
      [memberOrder],
    );
    check("the carrier is stored", order.trackingCarrier, "Probe Courier");
    check("the number", order.trackingNumber, "PC-12345");
    check("and the link", order.trackingUrl, "https://example.com/track/PC-12345");

    const [event] = await db.query(
      "SELECT message FROM orderevent WHERE orderId = (SELECT id FROM `order` WHERE number = ?) AND type = 'TRACKING'",
      [memberOrder],
    );
    check("the history records that it happened", Boolean(event), true);
    // The number is not quoted into the log: a history is read aloud over the
    // telephone, and chasing a parcel by a number read out of a log is how
    // the wrong parcel gets chased.
    check("without quoting the number itself", event.message.includes("PC-12345"), false);

    const portal = await member.get(`/account/orders/${memberOrder}`);
    check("the customer sees the carrier", portal.text.includes("Probe Courier"), true);
    check("the number", portal.body.includes("PC-12345"), true);
    check(
      "and a link that is nofollowed, because it is not our site",
      portal.raw.includes('rel="nofollow noopener"'),
      true,
    );

    const receipt = await member.get(`/order/${memberOrder}`);
    check("and so does the receipt a guest would see", receipt.text.includes("PC-12345"), true);

    // Clearing every field is how a number typed onto the wrong order is
    // taken back.
    const after = await admin.get(`/admin/orders/${memberOrder}`);
    const clearForm = findForm(after.body, ['name="trackingNumber"']);
    const cleared = await admin.submit(`/admin/orders/${memberOrder}`, clearForm, {
      trackingCarrier: "",
      trackingNumber: "",
      trackingUrl: "",
    });
    check("an empty form clears it", cleared.text.includes("cleared"), true);
    const [gone] = await db.query(
      "SELECT trackingNumber FROM `order` WHERE number = ?",
      [memberOrder],
    );
    check("and the order holds no tracking again", gone.trackingNumber, null);
  }

  // --- an older guest order, claimed
  {
    const [variant] = await db.query(
      `SELECT v.id, p.slug FROM product p
       JOIN productvariant v ON v.productId = p.id
       WHERE p.status = 'PUBLISHED' AND v.isActive = 1 AND v.stock >= 4
       ORDER BY v.stock DESC LIMIT 1`,
    );

    // A genuine guest: its own browser, its own cart, no member cookie.
    const guest = visitor({ forwardedFor: "198.51.100.74" });
    const pdp = await guest.get(`/products/${variant.slug}?v=${variant.id}`);
    const addForm = findForm(pdp.body, [`name="variantId" value="${variant.id}"`]);
    await guest.submit(`/products/${variant.slug}?v=${variant.id}`, addForm, {
      qty: 1,
    });
    const checkout = await guest.get(GUEST_CHECKOUT);
    const form = findForm(checkout.body, ['name="customerName"']);
    const placed = await guest.submit(GUEST_CHECKOUT, form, {
      customerName: "E2E Guest",
      email: "e2e-guest@example.com",
      phone: "+1 555 0177",
      address1: "11 Guest Way",
      address2: "",
      city: "Guestville",
      state: "GV",
      postalCode: "88022",
      country: "Testland",
      notes: "",
    });
    const guestOrder = (placed.location ?? "").replace("/order/", "");

    const [before] = await db.query(
      "SELECT customerId FROM `order` WHERE number = ?",
      [guestOrder],
    );
    check("a guest order belongs to nobody", before.customerId, null);

    const page = await member.get("/account/orders");
    const claim = findForm(page.body, ['name="contact"', 'name="number"']);
    check("the orders tab offers a way to add one", Boolean(claim), true);

    const wrong = await member.submit("/account/orders", claim, {
      number: guestOrder,
      contact: "not-the-email@example.com",
    });
    check(
      "the wrong contact is refused",
      wrong.text.includes("could not match that order number"),
      true,
    );
    const [still] = await db.query(
      "SELECT customerId FROM `order` WHERE number = ?",
      [guestOrder],
    );
    check("and nothing is attached", still.customerId, null);

    // The proof required is exactly what /order/lookup asks for, because
    // passing that check already shows you the whole receipt.
    const taken = await member.submit("/account/orders", claim, {
      number: guestOrder,
      contact: "e2e-guest@example.com",
    });
    check("the right one works", taken.text.includes("is now in your account"), true);

    const row = await memberRow(MEMBER.email);
    const [after] = await db.query(
      "SELECT customerId FROM `order` WHERE number = ?",
      [guestOrder],
    );
    check("the order moves into the account", after.customerId, row.id);

    const listed = await member.get("/account/orders");
    check("and is listed there", listed.body.includes(guestOrder), true);

    // Somebody else passing the same check still cannot take it away.
    const other = visitor({ forwardedFor: "198.51.100.75" });
    const reg = await other.get("/account/login");
    const loginForm = findForm(reg.body, ['name="password"']);
    await other.submit("/account/login", loginForm, OTHER);
    const stolenPage = await other.get("/account/orders");
    const stealForm = findForm(stolenPage.body, ['name="contact"', 'name="number"']);
    const steal = await other.submit("/account/orders", stealForm, {
      number: guestOrder,
      contact: "e2e-guest@example.com",
    });
    check(
      "an order already in an account is not moved by a form",
      steal.text.includes("already attached to another account"),
      true,
    );
    const [unmoved] = await db.query(
      "SELECT customerId FROM `order` WHERE number = ?",
      [guestOrder],
    );
    check("and stays where it was", unmoved.customerId, row.id);
  }

  // --- signing in, and the password
  {
    const returning = visitor({ forwardedFor: "198.51.100.76" });
    const page = await returning.get("/account/login");
    const form = findForm(page.body, ['name="password"']);

    const wrong = await returning.submit("/account/login", form, {
      email: MEMBER.email,
      password: "not-the-password",
    });
    check("the wrong password is refused", wrong.location, null);
    check(
      "without saying which half was wrong",
      wrong.text.includes("do not match an account"),
      true,
    );
    check("and no session is granted", Boolean(returning.cookie("member_session")), false);

    const unknown = await returning.submit("/account/login", form, {
      email: "nobody-at-all@example.com",
      password: "not-the-password",
    });
    // Identical wording: a different message here would turn the form into
    // an account enumerator.
    check(
      "an unknown address is refused in the same words",
      unknown.text.includes("do not match an account"),
      true,
    );

    const good = await returning.submit("/account/login", form, {
      email: MEMBER.email,
      password: MEMBER.password,
    });
    check("the right password signs in", good.status, 303);
    check("into the portal", (good.location ?? "").startsWith("/account"), true);
    check("granting a session", Boolean(returning.cookie("member_session")), true);

    /*
     * Where "come back to checkout" is allowed to send somebody.
     *
     * The form carries a flag, not a path, so the only thing a forged POST
     * can put in `next` is a word the action does not recognise -- and an
     * unrecognised word is the portal. These three are the shapes that turn a
     * redirect parameter into an open redirect everywhere it is a URL.
     */
    for (const forged of [
      "https://evil.example/pwn",
      "//evil.example/pwn",
      "/\\evil.example",
    ]) {
      const sneak = visitor({ forwardedFor: "198.51.100.77" });
      const form = findForm((await sneak.get("/account/login")).body, [
        'name="password"',
      ]);
      const out = await sneak.submit("/account/login", form, {
        email: MEMBER.email,
        password: MEMBER.password,
        next: forged,
      });
      check(
        `a forged next (${forged}) lands in the portal`,
        (out.location ?? "").startsWith("/account"),
        true,
      );
    }

    // And the one word it does take does what checkout needs.
    {
      const back = visitor({ forwardedFor: "198.51.100.78" });
      const form = findForm((await back.get("/account/login?next=checkout")).body, [
        'name="password"',
      ]);
      const out = await back.submit("/account/login?next=checkout", form, {
        email: MEMBER.email,
        password: MEMBER.password,
      });
      check(
        "signing in from checkout goes back to checkout",
        (out.location ?? "").startsWith("/checkout"),
        true,
      );
      check(
        "and never has to answer the guest question",
        (out.location ?? "").includes("as=guest"),
        false,
      );
    }

    const row = await memberRow(MEMBER.email);
    check("and stamping when they last signed in", Boolean(row.lastLoginAt), true);

    // Changing the password ends every other session, exactly: the epoch is
    // a counter in the token, not a clock comparison.
    const beforeEpoch = Number(row.sessionEpoch);
    const profile = await returning.get("/account/profile");
    const passwordForm = findForm(profile.body, ['name="current"']);

    const mismatch = await returning.submit("/account/profile", passwordForm, {
      current: MEMBER.password,
      password: "a-new-password-1",
      confirm: "a-different-one-2",
    });
    check(
      "two different new passwords are refused",
      mismatch.text.includes("do not match"),
      true,
    );

    const wrongCurrent = await returning.submit("/account/profile", passwordForm, {
      current: "not-the-password",
      password: "a-new-password-1",
      confirm: "a-new-password-1",
    });
    check(
      "and so is the wrong current one",
      wrongCurrent.text.includes("not your current password"),
      true,
    );
    check(
      "the epoch has not moved",
      Number((await memberRow(MEMBER.email)).sessionEpoch),
      beforeEpoch,
    );

    const changed = await returning.submit("/account/profile", passwordForm, {
      current: MEMBER.password,
      password: "a-new-password-1",
      confirm: "a-new-password-1",
    });
    check("a good change is accepted", changed.text.includes("Password changed"), true);
    check(
      "the epoch moves on, which is what revokes the other sessions",
      Number((await memberRow(MEMBER.email)).sessionEpoch),
      beforeEpoch + 1,
    );

    const stillIn = await returning.get("/account/orders");
    check("the browser that changed it stays signed in", stillIn.status, 200);

    // `member` is the other browser, holding a token signed with the old
    // epoch. It is refused on its next request rather than at token expiry.
    // The status is not asserted: the Proxy lets a cookie it cannot verify
    // through, so the refusal comes from the page, and what matters is that
    // the orders are not in the answer.
    const evicted = await member.get("/account/orders");
    check(
      "the other browser no longer gets the orders",
      evicted.body.includes(memberOrder),
      false,
    );

    MEMBER.password = "a-new-password-1";
  }

  // --- a closed account cannot sign in
  {
    const row = await memberRow(MEMBER.email);
    const admin = await adminVisitor();

    const list = await admin.get("/admin/customers");
    check("the admin lists the account", list.body.includes(MEMBER.email), true);

    const detail = await admin.get(`/admin/customers/${row.id}`);
    check("and shows it in full", detail.status, 200);
    check("with their orders on it", detail.body.includes(memberOrder), true);

    const form = findForm(detail.body, ['name="active"']);
    const closed = await admin.submit(`/admin/customers/${row.id}`, form, {
      active: "no",
    });
    check("closing it works", closed.text.includes("account is closed"), true);
    check("the row is deactivated", Number((await memberRow(MEMBER.email)).isActive), 0);
    // Closing bumps the epoch as well, so reopening does not hand back the
    // token somebody was holding when it closed.
    check(
      "and the open session is revoked",
      Number((await memberRow(MEMBER.email)).sessionEpoch),
      Number(row.sessionEpoch) + 1,
    );

    const refused = visitor({ forwardedFor: "198.51.100.77" });
    const page = await refused.get("/account/login");
    const loginForm = findForm(page.body, ['name="password"']);
    const tried = await refused.submit("/account/login", loginForm, {
      email: MEMBER.email,
      password: MEMBER.password,
    });
    check("a closed account cannot sign in", tried.location, null);
    // Only said once the password was right, so it tells an attacker nothing
    // they did not already have.
    check(
      "and is told so, having got the password right",
      tried.text.includes("has been closed"),
      true,
    );

    const reopened = await admin.submit(`/admin/customers/${row.id}`, form, {
      active: "yes",
    });
    check("reopening works too", reopened.text.includes("can sign in again"), true);
    check("the row is active again", Number((await memberRow(MEMBER.email)).isActive), 1);
  }

  // --- the header, and signing out
  {
    const page = await get("/");
    check(
      "the storefront header offers a way in",
      page.body.includes('href="/account/login"') ||
        page.body.includes('href="/account"'),
      true,
    );

    const signedIn = visitor({ forwardedFor: "198.51.100.78" });
    const login = await signedIn.get("/account/login");
    const form = findForm(login.body, ['name="password"']);
    await signedIn.submit("/account/login", form, {
      email: MEMBER.email,
      password: MEMBER.password,
    });

    const portal = await signedIn.get("/account");
    const out = findForm(portal.body, ["Sign out"]);
    check("the portal offers a sign-out", Boolean(out), true);

    const left = await signedIn.submit("/account", out);
    check("signing out sends them to the shop", left.status, 303);
    check("and back to the front page", left.location, "/");

    const after = await signedIn.get("/account");
    check("the portal is shut again", after.status, 307);
  }

  // --- stock the member's orders took, put back, and the rows removed
  {
    const rows = await db.query(
      `SELECT i.variantId, i.qty FROM orderitem i
       JOIN \`order\` o ON o.id = i.orderId
       JOIN customer c ON c.id = o.customerId
       WHERE c.email IN (?, ?)`,
      [MEMBER.email, OTHER.email],
    );
    for (const row of rows) {
      if (!row.variantId) continue;
      await db.query(
        "UPDATE productvariant SET stock = stock + ? WHERE id = ?",
        [row.qty, row.variantId],
      );
      await resyncRollupFor(row.variantId);
    }

    await wipeMembers();
    check(
      "the probe accounts are gone",
      Number(
        (
          await db.query(
            "SELECT COUNT(*) n FROM customer WHERE email IN (?, ?)",
            [MEMBER.email, OTHER.email],
          )
        )[0].n,
      ),
      0,
    );
    check(
      "and so are their orders",
      Number(
        (
          await db.query(
            "SELECT COUNT(*) n FROM `order` WHERE email IN (?, ?, ?)",
            [MEMBER.email, OTHER.email, "e2e-guest@example.com"],
          )
        )[0].n,
      ),
      0,
    );
  }
}

// Every empty cart this run left behind: a browse that never got as far as
// adding something still creates one, and the shop has no account to hang it
// on. Carts with items in them are deleted by the sections that filled them.
await db.query(
  `DELETE FROM cart
    WHERE createdAt >= ?
      AND id NOT IN (SELECT cartId FROM cartitem)`,
  [RUN_STARTED],
);
check(
  "no cart from this run is left behind",
  Number(
    (
      await db.query("SELECT COUNT(*) n FROM cart WHERE createdAt >= ?", [
        RUN_STARTED,
      ])
    )[0].n,
  ),
  0,
);

await db.end();
console.log(
  `\n${failures === 0 ? "ALL PASSED" : "FAILURES PRESENT"} -- ${checks - failures}/${checks} checks passed\n`,
);
process.exit(failures === 0 ? 0 : 1);
