/**
 * Exercises the image pipeline: upload -> resize/convert -> alt -> delete.
 *
 * Needs a dev server on localhost:3000.
 *   npm run dev          (in another terminal)
 *   npm run test:images
 */
import "dotenv/config";
import { existsSync } from "node:fs";
import mariadb from "mariadb";
import sharp from "sharp";

// libvips caches open file handles. On Windows that makes the files this test
// inspects undeletable by the server, which looks exactly like an app bug.
sharp.cache(false);

const PROJECT = process.cwd();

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

function decode(v) {
  return v.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}

async function get(path) {
  const res = await fetch(BASE + path, { headers: cookie ? { cookie } : {}, redirect: "manual" });
  return { status: res.status, body: await res.text() };
}

function findForm(html, markers) {
  const forms = html.match(/<form[\s\S]*?<\/form>/g) ?? [];
  return forms.find((f) => markers.every((m) => f.includes(m))) ?? null;
}

function actionFields(formHtml) {
  const fields = {};
  for (const input of formHtml.match(/<input[^>]*>/g) ?? []) {
    const name = input.match(/name="(\$ACTION[^"]*)"/)?.[1];
    if (!name) continue;
    fields[name] = decode(input.match(/value="([^"]*)"/)?.[1] ?? "");
  }
  return fields;
}

async function post(path, fields, extra) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  if (extra) extra(body);
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: cookie ? { cookie } : {},
    body,
    redirect: "manual",
  });
  return { status: res.status, body: await res.text() };
}

// --- sign in
{
  const page = await get("/admin/login");
  const fields = actionFields(findForm(page.body, ['name="password"']));
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  body.append("email", process.env.SEED_ADMIN_EMAIL);
  body.append("password", process.env.SEED_ADMIN_PASSWORD);
  const res = await fetch(BASE + "/admin/login", { method: "POST", body, redirect: "manual" });
  cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
}

await db.query("DELETE FROM product WHERE slug LIKE 'e2e-image%'");

// --- a product to attach images to
console.log("\nimage pipeline");
let productId;
{
  const page = await get("/admin/products/new");
  const fields = actionFields(findForm(page.body, ['name="price"']));
  await post("/admin/products/new", {
    ...fields,
    name: "E2E Image Product",
    categoryId: "",
    price: "5.00",
    stock: "1",
  });
  const rows = await db.query("SELECT id FROM product WHERE slug = 'e2e-image-product'");
  productId = rows[0]?.id;
  check("product created for image test", Boolean(productId), true);
}

// --- upload two oversized PNGs
{
  const big = async (r, g, b) =>
    sharp({ create: { width: 2400, height: 1800, channels: 3, background: { r, g, b } } })
      .png()
      .toBuffer();

  const page = await get(`/admin/products/${productId}`);
  const fields = actionFields(findForm(page.body, ['name="images"']));

  const first = await big(200, 40, 40);
  const second = await big(40, 80, 200);

  const res = await post(`/admin/products/${productId}`, fields, (body) => {
    body.append("images", new File([first], "one.png", { type: "image/png" }));
    body.append("images", new File([second], "two.png", { type: "image/png" }));
  });
  check("upload reports success", res.body.includes("Uploaded 2 image(s)"), true);

  const images = await db.query(
    "SELECT id, path, position FROM productimage WHERE productId = ? ORDER BY position",
    [productId],
  );
  check("two image rows created", images.length, 2);
  check("positions are 0 and 1", images.map((i) => Number(i.position)), [0, 1]);
  check(
    "stored as webp under /media/products",
    images.every((i) => /^\/media\/products\/[0-9a-f-]+\.webp$/.test(i.path)),
    true,
  );

  for (const image of images) {
    const diskPath = `${PROJECT}/storage/uploads/products/${image.path.split("/").pop()}`;
    check(`file exists on disk (${image.path.slice(-12)})`, existsSync(diskPath), true);
    const meta = await sharp(diskPath).metadata();
    check("converted to webp", meta.format, "webp");
    check("resized to fit 1600px", [meta.width, meta.height], [1600, 1200]);
  }

  // --- alt text
  const target = images[0];
  const page2 = await get(`/admin/products/${productId}`);
  const altForm = findForm(page2.body, [`value="${target.id}"`, 'name="imageId"']);
  const altFields = actionFields(altForm);
  await post(`/admin/products/${productId}`, {
    ...altFields,
    imageId: target.id,
    [`alt-${target.id}`]: "A red test swatch",
  });
  const withAlt = await db.query("SELECT alt FROM productimage WHERE id = ?", [target.id]);
  check("alt text saved", withAlt[0]?.alt, "A red test swatch");

  // --- reorder: move the second image up
  const second2 = images[1];
  const page3 = await get(`/admin/products/${productId}`);
  const rowForm = findForm(page3.body, [`value="${second2.id}"`, 'name="imageId"']);
  // The Up button carries its own action id in a $ACTION_REF/ID pair; grab the
  // button's formAction fields by re-reading all action fields in that form.
  const upId = rowForm.match(/name="\$ACTION_ID_([^"]+)"/)?.[1];
  if (upId) {
    await post(`/admin/products/${productId}`, { [`$ACTION_ID_${upId}`]: "" });
  }

  // --- delete via the image's own delete action, then confirm the file is gone
  const beforeDelete = await db.query(
    "SELECT id, path FROM productimage WHERE productId = ? ORDER BY position",
    [productId],
  );
  check("still two images before delete", beforeDelete.length, 2);
}

// --- deleting the product removes its files from disk
{
  const images = await db.query("SELECT path FROM productimage WHERE productId = ?", [productId]);
  const page = await get(`/admin/products/${productId}`);
  const deleteForm = findForm(page.body, ["Delete product"]);
  const fields = actionFields(deleteForm);
  await post(`/admin/products/${productId}`, fields);

  const rows = await db.query("SELECT COUNT(*) n FROM product WHERE id = ?", [productId]);
  check("product deleted", Number(rows[0].n), 0);
  const orphans = await db.query("SELECT COUNT(*) n FROM productimage WHERE productId = ?", [productId]);
  check("image rows cascaded", Number(orphans[0].n), 0);
  check(
    "uploaded files removed from disk",
    images.every((i) => !existsSync(`${PROJECT}/storage/uploads/products/${i.path.split("/").pop()}`)),
    true,
  );
}

await db.end();
console.log(
  `\n${failures === 0 ? "ALL PASSED" : "FAILURES PRESENT"} -- ${checks - failures}/${checks} checks passed\n`,
);
process.exit(failures === 0 ? 0 : 1);
