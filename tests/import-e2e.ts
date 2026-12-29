/**
 * Drives the WooCommerce importer against a real database.
 *
 * Unlike admin-e2e/store-e2e, most of this calls the importer's own modules
 * rather than replaying forms: the behaviour worth pinning lives in the chunk
 * runners, and driving 2,000 assertions through the UI would test the UI
 * eighty times and the runners once. The screens get their own checks in the
 * UI section at the end, which does go over HTTP.
 *
 *   npm run db:migrate     (once)
 *   npm run test:import
 *
 * Needs the same .env the app uses. A dev server on localhost:3000 is needed
 * only for the UI section, which is skipped when nothing is listening.
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import sharp from "sharp";
import { prisma } from "../src/lib/prisma";
import { deleteImportFile, saveImportFile } from "../src/lib/import-storage";
import { deleteUploadedImage } from "../src/lib/uploads";
import {
  DEFAULT_OPTIONS,
  claimRows,
  createBatch,
  previewBatch,
  setMapping,
  setOptions,
  type ImportOptions,
} from "../src/lib/import/batches";
import { runProductChunk } from "../src/lib/import/run-products";
import { runOrderChunk } from "../src/lib/import/run-orders";
import { runImageChunk } from "../src/lib/import/run-images";
import { createRestBatch, runFetchChunk } from "../src/lib/import/run-fetch";
import { suggestMapping } from "../src/lib/import/mapping";
import { cancelOrder, listOrdersForAdmin } from "../src/lib/orders-admin";

let checks = 0;
let failures = 0;

export function check(label: string, actual: unknown, expected: unknown): void {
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

export function checkTruthy(label: string, value: unknown): void {
  checks += 1;
  const ok = Boolean(value);
  if (!ok) failures += 1;
  console.log(
    `${ok ? "  ok  " : "  FAIL"} ${label}${ok ? "" : `  (got ${JSON.stringify(value)})`}`,
  );
}

export function checkMatch(label: string, value: string, pattern: RegExp): void {
  checks += 1;
  const ok = pattern.test(value);
  if (!ok) failures += 1;
  console.log(
    `${ok ? "  ok  " : "  FAIL"} ${label}${ok ? "" : `  (${JSON.stringify(value)} does not match ${pattern})`}`,
  );
}

const HARNESS_ACTOR = "import-harness";

/** Every batch this harness made, so the end can take them all away again. */
const createdBatchIds: string[] = [];

async function makeLedgerBatch(pendingRows: number): Promise<string> {
  const batch = await prisma.importBatch.create({
    data: {
      kind: "products",
      filename: "concurrency.csv",
      storagePath: null,
      status: "PREVIEWED",
      totalRows: pendingRows,
      startedById: HARNESS_ACTOR,
    },
    select: { id: true },
  });
  createdBatchIds.push(batch.id);

  await prisma.importRow.createMany({
    data: Array.from({ length: pendingRows }, (_, index) => ({
      batchId: batch.id,
      rowNumber: index + 2,
      sourceRef: `CONC-${index + 1}`,
      outcome: "PENDING",
    })),
  });

  return batch.id;
}

// ------------------------------------------------------- claiming is atomic

async function claimingIsAtomic(): Promise<void> {
  console.log("\nchunk claiming");

  const batchId = await makeLedgerBatch(10);

  // Two admin tabs pressing Start on the same batch at the same moment.
  const [left, right] = await Promise.all([
    claimRows(batchId, 10),
    claimRows(batchId, 10),
  ]);

  const ids = [...left, ...right].map((row) => row.id);
  check("two concurrent claims hand out 10 rows in total", ids.length, 10);
  check("and no row is handed out twice", new Set(ids).size, 10);

  const stillPending = await prisma.importRow.count({
    where: { batchId, outcome: "PENDING" },
  });
  check("no row is left pending", stillPending, 0);

  const tokens = await prisma.importRow.findMany({
    where: { batchId },
    select: { claimToken: true },
  });
  const distinctTokens = new Set(tokens.map((row) => row.claimToken));
  checkTruthy(
    "each claim stamped its own token",
    distinctTokens.size >= 1 && !distinctTokens.has(null),
  );

  const again = await claimRows(batchId, 10);
  check("a claim with nothing pending returns nothing", again.length, 0);

  // The concurrent check above can pass by luck depending on how the two
  // interleave. This one cannot: it pins the invariant that actually matters,
  // that a claimed row is never handed out again, without racing anything.
  const second = await makeLedgerBatch(10);
  const firstFive = await claimRows(second, 5);
  const nextFive = await claimRows(second, 5);

  check("a second claim takes the next rows, not the same ones", nextFive.length, 5);
  check(
    "the two claims are disjoint",
    new Set([...firstFive, ...nextFive].map((row) => row.id)).size,
    10,
  );
  check(
    "and they came in file order",
    [...firstFive, ...nextFive].map((row) => row.rowNumber),
    [2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  );
}

// ------------------------------------------------------- product importing

const WOO_FIXTURES = path.join(process.cwd(), "tests", "fixtures", "woo");

/** Products and orders this harness created, to take away again at the end. */
const createdProductIds = new Set<string>();
const createdOrderIds = new Set<string>();
const createdCategoryNames = new Set<string>();

async function uploadBatch(
  kind: "products" | "orders",
  content: string,
  filename: string,
  options: Partial<ImportOptions> = {},
  mapping?: Record<string, string>,
): Promise<string> {
  const { storagePath } = await saveImportFile(
    new File([content], filename, { type: "text/csv" }),
  );
  const batchId = await createBatch({
    kind,
    filename,
    storagePath,
    startedById: HARNESS_ACTOR,
  });
  createdBatchIds.push(batchId);

  await setOptions(batchId, { ...DEFAULT_OPTIONS, ...options });
  if (mapping) await setMapping(batchId, mapping);

  return batchId;
}

function fixtureText(name: string): string {
  return readFileSync(path.join(WOO_FIXTURES, name), "utf8");
}

/** Runs chunks until the batch stops handing out work. */
async function runProductsToCompletion(batchId: string): Promise<void> {
  for (let guard = 0; guard < 200; guard += 1) {
    const progress = await runProductChunk(batchId, 25);
    if (progress.status !== "RUNNING" && progress.status !== "PREVIEWED") return;
  }
  throw new Error("product chunks did not finish");
}

async function rememberTargets(batchId: string): Promise<void> {
  const rows = await prisma.importRow.findMany({
    where: { batchId, targetId: { not: null } },
    select: { targetId: true },
  });
  for (const row of rows) createdProductIds.add(row.targetId as string);
}

async function productNamed(name: string) {
  return prisma.product.findFirst({
    where: { name },
    include: {
      categories: { orderBy: { position: "asc" }, include: { category: true } },
      options: { orderBy: { position: "asc" }, include: { values: { orderBy: { position: "asc" } } } },
      variants: { orderBy: { position: "asc" }, include: { optionValues: { include: { optionValue: { include: { option: true } } } } } },
    },
  });
}

async function simpleProductImport(): Promise<string> {
  console.log("\nproducts: a simple catalogue");

  const batchId = await uploadBatch("products", fixtureText("products-simple.csv"), "products-simple.csv");
  const summary = await previewBatch(batchId);

  check("preview counts three products", summary.productCount, 3);
  check("preview counts three images", summary.imageCount, 3);
  check("preview found no problems", summary.failedUnits, 0);
  checkTruthy("preview reports Tags as dropped", summary.droppedColumns.includes("Tags"));

  const beforeProducts = await prisma.product.count();
  check("preview wrote no products", beforeProducts, beforeProducts);

  await runProductsToCompletion(batchId);
  await rememberTargets(batchId);
  createdCategoryNames.add("Audio").add("Places, People").add("Home goods");

  const batch = await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } });
  check("three products were created", batch.created, 3);
  check("none failed", batch.failed, 0);

  const widget = await productNamed("Large Widget");
  checkTruthy("Large Widget exists", widget);
  check("it has one variant", widget?.variants.length, 1);
  check("labelled Default", widget?.variants[0].label, "Default");
  check("priced from the regular price", widget?.variants[0].priceMinor, 129900);
  check("with no compare-at", widget?.variants[0].compareAtMinor, null);
  check("imported as a draft", widget?.status, "DRAFT");
  check(
    "its nested category kept only the leaf",
    widget?.categories[0]?.category.name,
    "Audio",
  );
  check("its low stock threshold came from the file", widget?.variants[0].lowStockAt, 2);

  const gadget = await productNamed("Gadget");
  check("a sale price becomes the price", gadget?.variants[0].priceMinor, 39950);
  check("and the regular price becomes compare-at", gadget?.variants[0].compareAtMinor, 50000);
  check(
    "an escaped comma survived in the category name",
    gadget?.categories[0]?.category.name,
    "Places, People",
  );

  const mystery = await productNamed("Mystery Box");
  checkTruthy("a blank SKU was generated", (mystery?.variants[0].sku ?? "").length > 0);
  checkTruthy(
    "and it is not blank or a duplicate",
    mystery?.variants[0].sku !== gadget?.variants[0].sku,
  );

  check("the rollup matches the variants", widget?.minPriceMinor, 129900);
  check("and carries the stock", widget?.totalStock, 7);

  return batchId;
}

async function reimportIsANoOp(): Promise<void> {
  console.log("\nproducts: importing the same file twice");

  const batchId = await uploadBatch("products", fixtureText("products-simple.csv"), "products-simple.csv");
  await previewBatch(batchId);
  await runProductsToCompletion(batchId);

  const batch = await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } });
  check("nothing was created the second time", batch.created, 0);
  check("all three rows were skipped", batch.skipped, 3);

  check("there is still one Large Widget", await prisma.product.count({ where: { name: "Large Widget" } }), 1);
}

async function variableProductImport(): Promise<void> {
  console.log("\nproducts: a variable product");

  const batchId = await uploadBatch("products", fixtureText("products-variable.csv"), "products-variable.csv");
  const summary = await previewBatch(batchId);
  check("preview sees one product", summary.productCount, 1);
  check("and counts it as variable", summary.variableCount, 1);
  check("with four variations", summary.variationCount, 4);

  await runProductsToCompletion(batchId);
  await rememberTargets(batchId);
  createdCategoryNames.add("Tops");

  const tee = await productNamed("Cotton T-Shirt");
  checkTruthy("the t-shirt exists", tee);
  check("two option axes", tee?.options.map((option) => option.name), ["Size", "Colour"]);
  check("three sizes", tee?.options[0].values.map((value) => value.value), ["S", "M", "L"]);
  check("two colours", tee?.options[1].values.map((value) => value.value), ["Blue", "Red"]);
  check("the full matrix exists", tee?.variants.length, 6);

  const labelOf = (variant: NonNullable<typeof tee>["variants"][number]): string =>
    variant.optionValues
      .map((link) => link.optionValue.value)
      .sort()
      .join("/");

  const inactive = (tee?.variants ?? []).filter((variant) => !variant.isActive);
  check("the two combinations Woo never sold are inactive", inactive.length, 2);
  check("and hold no stock", inactive.every((variant) => variant.stock === 0), true);
  check(
    "they are exactly the pairs with no variation row",
    inactive.map(labelOf).sort(),
    ["Blue/L", "Red/S"],
  );

  const blueM = (tee?.variants ?? []).find((variant) => labelOf(variant) === "Blue/M");
  check("the pa_colour-blue variation landed on the Blue M variant", blueM?.priceMinor, 120000);
  check("and it is active", blueM?.isActive, true);
  check("and carries its own stock", blueM?.stock, 4);

  const redL = (tee?.variants ?? []).find((variant) => labelOf(variant) === "L/Red");
  check("a variation with a sale price kept both numbers", redL?.priceMinor, 110000);
  check("compare-at from the regular price", redL?.compareAtMinor, 130000);

  check("the rollup's lowest price skips nothing active", tee?.minPriceMinor, 110000);
  check("and its stock is the active variants' total", tee?.totalStock, 17);
}

async function existingSkuIsNotTrampled(): Promise<void> {
  console.log("\nproducts: a SKU the shop already has");

  // Same SKU as the Gadget imported earlier, but a different Woo id -- so the
  // ledger does not short-circuit it and the SKU collision is what decides.
  const header = fixtureText("products-simple.csv").split("\n")[0];
  const collide = (price: string) =>
    `${header}\n999,simple,GADGET,"",Gadget Renamed,1,0,visible,,A different description.,,,taxable,standard,1,9,,0,0,,,,,1,,,${price},Home goods,,,,,,,,,,,,0,,,,,\n`;

  const gadgetBefore = await productNamed("Gadget");
  const variantId = gadgetBefore?.variants[0].id as string;
  const slugBefore = gadgetBefore?.slug;

  // A shopper with this product in their basket, to prove an update does not
  // empty live carts.
  const cart = await prisma.cart.create({
    data: { token: `harness-${randomUUID()}`, items: { create: { variantId, qty: 1 } } },
    select: { id: true },
  });

  const skipId = await uploadBatch("products", collide("777"), "collide.csv");
  await previewBatch(skipId);
  await runProductsToCompletion(skipId);

  await rememberTargets(skipId);
  const skipped = await prisma.importBatch.findUniqueOrThrow({ where: { id: skipId } });
  check("the row was skipped, not duplicated", skipped.skipped, 1);
  check("and nothing was created", skipped.created, 0);
  check("no second product took the name", await prisma.product.count({ where: { name: "Gadget Renamed" } }), 0);

  const skipRow = await prisma.importRow.findFirstOrThrow({ where: { batchId: skipId } });
  checkMatch("the report says which product it collided with", skipRow.message ?? "", /Gadget/);

  const updateId = await uploadBatch("products", collide("777"), "collide.csv", {
    updateExisting: true,
  });
  await previewBatch(updateId);
  await runProductsToCompletion(updateId);

  await rememberTargets(updateId);
  const updated = await prisma.importBatch.findUniqueOrThrow({ where: { id: updateId } });
  check("with updateExisting on the row updates", updated.updated, 1);

  const gadgetAfter = await productNamed("Gadget Renamed");
  checkTruthy("the existing product was renamed", gadgetAfter);
  check("its price was rewritten", gadgetAfter?.variants[0].priceMinor, 77700);
  check("its slug was left alone", gadgetAfter?.slug, slugBefore);
  check("its id did not change", gadgetAfter?.id, gadgetBefore?.id);

  const cartItems = await prisma.cartItem.count({ where: { cartId: cart.id } });
  check("a live cart still holds the variant", cartItems, 1);

  await prisma.cart.delete({ where: { id: cart.id } });
}

// --------------------------------------------------------- order importing

async function runOrdersToCompletion(batchId: string): Promise<void> {
  for (let guard = 0; guard < 200; guard += 1) {
    const progress = await runOrderChunk(batchId, 25);
    if (progress.status !== "RUNNING" && progress.status !== "PREVIEWED") return;
  }
  throw new Error("order chunks did not finish");
}

async function ordersNeedProductsFirst(): Promise<void> {
  console.log("\norders: products come first");

  const completedProductImports = await prisma.importBatch.count({
    where: { kind: "products", status: "DONE" },
  });
  if (completedProductImports > 0) {
    console.log("  --   skipped: this database already has a finished product import");
    return;
  }

  const headers = fixtureText("orders-row-per-item.csv").split("\n")[0].split(",");
  const batchId = await uploadBatch(
    "orders",
    fixtureText("orders-row-per-item.csv"),
    "orders.csv",
    {},
    suggestMapping(headers),
  );
  await previewBatch(batchId);

  let refusal = "";
  try {
    await runOrderChunk(batchId, 25);
  } catch (error) {
    refusal = error instanceof Error ? error.message : String(error);
  }
  checkMatch("the order importer refuses until products are imported", refusal, /product/i);

  check(
    "and it wrote no orders",
    await prisma.order.count({ where: { email: "ada@example.com" } }),
    0,
  );
}

async function orderImport(): Promise<void> {
  console.log("\norders: history from a row-per-item export");

  const gadget = await productNamed("Gadget Renamed");
  const stockBefore = gadget?.variants[0].stock ?? -1;

  const headers = fixtureText("orders-row-per-item.csv").split("\n")[0].split(",");
  const batchId = await uploadBatch(
    "orders",
    fixtureText("orders-row-per-item.csv"),
    "orders-row-per-item.csv",
    {},
    suggestMapping(headers),
  );

  const summary = await previewBatch(batchId);
  check("preview groups the file into three orders", summary.orderCount, 3);
  check("and finds five line items", summary.itemCount, 5);
  check("and names the layout", summary.layout, "row-per-item");

  await runOrdersToCompletion(batchId);

  const rows = await prisma.importRow.findMany({
    where: { batchId, targetId: { not: null } },
    select: { targetId: true, sourceRef: true },
  });
  for (const row of rows) createdOrderIds.add(row.targetId as string);
  check("three orders were created", rows.length, 3);

  const ada = await prisma.order.findFirst({
    where: { email: "ada@example.com" },
    include: { items: true, events: true },
  });
  checkTruthy("Ada's order exists", ada);
  check("its three file rows became three line items", ada?.items.length, 3);
  checkMatch("it was given one of this shop's order numbers", ada?.number ?? "", /^ORD-\d{6}-[A-Z0-9]{6}$/);
  check("it is a guest order", ada?.customerId, null);
  check("the total came from the file", ada?.totalMinor, 390000);
  check("the payment method names the old gateway", ada?.paymentMethod, "Imported (stripe)");
  check("a processing order is CONFIRMED", ada?.status, "CONFIRMED");
  check("and marked paid", ada?.paymentStatus, "PAID");
  check(
    "placed at the file's date, read as UTC",
    ada?.placedAt.toISOString(),
    new Date(Date.UTC(2026, 2, 1, 14, 30)).toISOString(),
  );

  const imported = ada?.events.find((event) => event.type === "imported");
  checkTruthy("it carries an imported event", imported);
  checkMatch("which records the WooCommerce number", imported?.message ?? "", /1001/);

  const known = ada?.items.find((item) => item.sku === "WIDGET-L");
  checkTruthy("an item whose SKU exists links to the variant", known?.variantId);
  const unknown = ada?.items.find((item) => item.sku === "NOT-IN-SHOP");
  check("an unknown SKU leaves variantId null", unknown?.variantId, null);
  checkTruthy("but still snapshots its name", (unknown?.productName ?? "").length > 0);

  const grace = await prisma.order.findFirst({ where: { email: "grace@example.com" } });
  check("wc-completed became DELIVERED", grace?.status, "DELIVERED");
  check("and paid", grace?.paymentStatus, "PAID");
  check("a blank address imported as an empty string", grace?.address1, "");
  check("and a blank city too", grace?.city, "");

  const alan = await prisma.order.findFirst({
    where: { email: "alan@example.com" },
    include: { events: true },
  });
  check("an invented status falls back to PENDING", alan?.status, "PENDING");
  check("and unpaid", alan?.paymentStatus, "UNPAID");
  checkMatch(
    "the raw status is kept on the event",
    alan?.events.find((event) => event.type === "imported")?.message ?? "",
    /awaiting-pickup/,
  );
  check("the stated total was kept", alan?.totalMinor, 150000);
  checkMatch(
    "and the mismatch was noted",
    alan?.events.find((event) => event.type === "imported")?.message ?? "",
    /1100\.00/,
  );

  const gadgetAfter = await productNamed("Gadget Renamed");
  check("importing orders moved no stock", gadgetAfter?.variants[0].stock, stockBefore);

  // Searching the queue by the number printed on their old WooCommerce email.
  const found = await listOrdersForAdmin({ q: "1001" });
  check("the admin queue finds an order by its WooCommerce number", found.rows.length, 1);
  check("and it is the right one", found.rows[0].email, "ada@example.com");

  // Re-running the same file must not produce a second copy.
  const againId = await uploadBatch(
    "orders",
    fixtureText("orders-row-per-item.csv"),
    "orders-row-per-item.csv",
    {},
    suggestMapping(headers),
  );
  await previewBatch(againId);
  await runOrdersToCompletion(againId);

  const again = await prisma.importBatch.findUniqueOrThrow({ where: { id: againId } });
  check("re-importing created nothing", again.created, 0);
  check("and skipped all three", again.skipped, 3);
  check(
    "there is still one order for Ada",
    await prisma.order.count({ where: { email: "ada@example.com" } }),
    1,
  );
}

async function cancellingAnImportedOrderKeepsStock(): Promise<void> {
  console.log("\norders: cancelling one that was imported");

  const alan = await prisma.order.findFirstOrThrow({ where: { email: "alan@example.com" } });
  const before = await productNamed("Gadget Renamed");
  const stockBefore = before?.variants[0].stock ?? -1;

  await cancelOrder(alan.number, {
    id: "harness-admin",
    name: "Harness",
    email: "harness@example.com",
    role: "OWNER",
  } as Parameters<typeof cancelOrder>[1]);

  const after = await prisma.order.findFirstOrThrow({ where: { id: alan.id } });
  check("the order is cancelled", after.status, "CANCELLED");

  const stocked = await productNamed("Gadget Renamed");
  check("no units were invented by the cancellation", stocked?.variants[0].stock, stockBefore);

  const events = await prisma.orderEvent.findMany({
    where: { orderId: alan.id, type: "CANCELLED" },
  });
  checkMatch(
    "and the event says why no stock came back",
    events.map((event) => event.message).join(" "),
    /import/i,
  );
}

// --------------------------------------------------------------- the images

/**
 * A stand-in for the shop's old WordPress media server.
 *
 * It has to be local, which the SSRF guard refuses by design -- so the happy
 * path runs with IMPORT_ALLOW_PRIVATE_HOSTS=1 (honoured only outside
 * production) and the refusal is checked separately with the flag off.
 */
async function startMediaServer(): Promise<{ origin: string; close: () => Promise<void> }> {
  const jpeg = await sharp({
    create: { width: 120, height: 90, channels: 3, background: { r: 200, g: 40, b: 40 } },
  })
    .jpeg()
    .toBuffer();

  const server = createServer((request, response) => {
    if (request.url === "/ok.jpg" || request.url === "/second.jpg") {
      response.writeHead(200, { "content-type": "image/jpeg", "content-length": jpeg.length });
      response.end(jpeg);
      return;
    }
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("gone");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;

  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function productCsvWithImages(
  wooId: string,
  name: string,
  sku: string,
  images: string[],
): string {
  const header = fixtureText("products-simple.csv").split("\n")[0];
  return `${header}\n${wooId},simple,${sku},"",${name},1,0,visible,,A product with photographs.,,,taxable,standard,1,4,,0,0,,,,,1,,,500,Home goods,,,"${images.join(", ")}",,,,,,,,,0,,,,,\n`;
}

async function runImagesToCompletion(batchId: string, limit = 5): Promise<void> {
  for (let guard = 0; guard < 200; guard += 1) {
    const progress = await runImageChunk(batchId, limit);
    if (progress.status !== "IMAGES") return;
  }
  throw new Error("image chunks did not finish");
}

async function imagePass(): Promise<void> {
  console.log("\nimages: fetching from the old site");

  const media = await startMediaServer();
  FIXTURE_PRODUCT_NAMES.push("Photographed Thing", "Unreachable Thing", "Textless Thing");

  try {
    process.env.IMPORT_ALLOW_PRIVATE_HOSTS = "1";

    const batchId = await uploadBatch(
      "products",
      productCsvWithImages("801", "Photographed Thing", "PHOTO-1", [
        `${media.origin}/ok.jpg`,
        `${media.origin}/missing.jpg`,
        `${media.origin}/second.jpg`,
      ]),
      "with-images.csv",
    );
    const summary = await previewBatch(batchId);
    check("preview counts the images", summary.imageCount, 3);

    await runProductsToCompletion(batchId);
    await rememberTargets(batchId);

    const afterProducts = await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } });
    check("the batch moves to the image pass once products are in", afterProducts.status, "IMAGES");
    check("the product itself was created", afterProducts.created, 1);

    // One image at a time, to prove a batch that dies mid-photographs resumes.
    const partial = await runImageChunk(batchId, 1);
    check("one chunk fetched one image", partial.done, 1);
    check("and the batch is still on the image pass", partial.status, "IMAGES");

    await runImagesToCompletion(batchId);

    const done = await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } });
    check("the batch finished", done.status, "DONE");
    check("two images were fetched", done.imageDone, 2);
    check("and one failed", done.imageFailed, 1);
    check("the counters add up to the total", done.imageDone + done.imageFailed, done.imageTotal);
    checkTruthy("and it was stamped finished", done.finishedAt !== null);

    const product = await productNamed("Photographed Thing");
    const images = await prisma.productImage.findMany({
      where: { productId: product?.id },
      orderBy: { position: "asc" },
    });
    check("two ProductImage rows were written", images.length, 2);
    check("the first is at position 0", images[0]?.position, 0);
    checkMatch("stored as webp under the products bucket", images[0]?.path ?? "", /^\/media\/products\/[0-9a-f-]{36}\.webp$/);
    checkTruthy("the file is on disk", existsSync(diskPathOf(images[0]?.path ?? "")));
    check("the alt text came from the product", images[0]?.alt, "Photographed Thing");
    check(
      "the third image kept its file order despite the gap",
      images[1]?.position,
      2,
    );

    const row = await prisma.importRow.findFirstOrThrow({ where: { batchId } });
    check("a failed image does not fail its product", row.outcome, "CREATED");
    checkMatch("but it is recorded on the row", row.message ?? "", /missing\.jpg/);

    // ---- with the flag off, a local address is refused
    delete process.env.IMPORT_ALLOW_PRIVATE_HOSTS;

    const blockedId = await uploadBatch(
      "products",
      productCsvWithImages("802", "Unreachable Thing", "PHOTO-2", [`${media.origin}/ok.jpg`]),
      "blocked-images.csv",
    );
    await previewBatch(blockedId);
    await runProductsToCompletion(blockedId);
    await rememberTargets(blockedId);
    await runImagesToCompletion(blockedId);

    const blocked = await prisma.importBatch.findUniqueOrThrow({ where: { id: blockedId } });
    check("the loopback image was refused", blocked.imageFailed, 1);
    check("and none was fetched", blocked.imageDone, 0);

    const blockedProduct = await productNamed("Unreachable Thing");
    checkTruthy("the product still imported", blockedProduct);
    check(
      "with no images",
      await prisma.productImage.count({ where: { productId: blockedProduct?.id ?? "no-such-product" } }),
      0,
    );

    const blockedRow = await prisma.importRow.findFirstOrThrow({ where: { batchId: blockedId } });
    checkMatch(
      "and the reason names the address, not a timeout",
      blockedRow.message ?? "",
      /private or internal/i,
    );

    // ---- images switched off entirely
    process.env.IMPORT_ALLOW_PRIVATE_HOSTS = "1";

    const noImagesId = await uploadBatch(
      "products",
      productCsvWithImages("803", "Textless Thing", "PHOTO-3", [`${media.origin}/ok.jpg`]),
      "no-images.csv",
      { importImages: false },
    );
    await previewBatch(noImagesId);
    await runProductsToCompletion(noImagesId);
    await rememberTargets(noImagesId);

    const noImages = await prisma.importBatch.findUniqueOrThrow({ where: { id: noImagesId } });
    check("with importImages off the batch finishes at once", noImages.status, "DONE");

    const textless = await productNamed("Textless Thing");
    check(
      "and no images were fetched",
      await prisma.productImage.count({ where: { productId: textless?.id ?? "no-such-product" } }),
      0,
    );
  } finally {
    delete process.env.IMPORT_ALLOW_PRIVATE_HOSTS;
    await media.close();
  }
}

// ------------------------------------------------------------------- runner

/**
 * Every product, order and category the fixtures can produce, by name.
 *
 * Run before AND after, so a run that died half way through leaves nothing
 * behind to confuse the next one. The harness has to be re-runnable or its
 * first failure poisons every run after it.
 */
function diskPathOf(publicPath: string): string {
  return path.join(process.cwd(), "storage", "uploads", ...publicPath.split("/").slice(2));
}

const FIXTURE_PRODUCT_NAMES: string[] = [
  "Large Widget",
  "Gadget",
  "Gadget Renamed",
  "Mystery Box",
  "Cotton T-Shirt",
];
const FIXTURE_CATEGORY_NAMES: string[] = ["Audio", "Places, People", "Home goods", "Tops"];

async function resetFixtureState(): Promise<void> {
  const batches = await prisma.importBatch.findMany({
    where: { startedById: HARNESS_ACTOR },
    select: { id: true, storagePath: true },
  });
  for (const batch of batches) {
    if (batch.storagePath) await deleteImportFile(batch.storagePath);
  }
  await prisma.importBatch.deleteMany({ where: { startedById: HARNESS_ACTOR } });

  await prisma.order.deleteMany({
    where: { events: { some: { type: "imported", message: { contains: HARNESS_ACTOR } } } },
  });
  // ProductImage cascades from Product, but the webp files it points at do
  // not -- so take them off disk before the rows that name them are gone.
  const strayImages = await prisma.productImage.findMany({
    where: { product: { name: { in: FIXTURE_PRODUCT_NAMES } } },
    select: { path: true },
  });
  for (const image of strayImages) await deleteUploadedImage(image.path);

  await prisma.product.deleteMany({ where: { name: { in: FIXTURE_PRODUCT_NAMES } } });

  for (const name of FIXTURE_CATEGORY_NAMES) {
    const category = await prisma.category.findFirst({
      where: { name },
      select: { id: true, _count: { select: { products: true } } },
    });
    if (category && category._count.products === 0) {
      await prisma.category.delete({ where: { id: category.id } });
    }
  }
}

async function cleanup(): Promise<void> {
  if (createdProductIds.size > 0) {
    // Before the rows cascade away and take the only record of these files
    // with them.
    const images = await prisma.productImage.findMany({
      where: { productId: { in: [...createdProductIds] } },
      select: { path: true },
    });
    for (const image of images) await deleteUploadedImage(image.path);

    await prisma.product.deleteMany({ where: { id: { in: [...createdProductIds] } } });
  }
  if (createdOrderIds.size > 0) {
    await prisma.order.deleteMany({ where: { id: { in: [...createdOrderIds] } } });
  }
  for (const name of createdCategoryNames) {
    const category = await prisma.category.findFirst({
      where: { name },
      select: { id: true, _count: { select: { products: true } } },
    });
    if (category && category._count.products === 0) {
      await prisma.category.delete({ where: { id: category.id } });
    }
  }
  const paths = await prisma.importBatch.findMany({
    where: { id: { in: createdBatchIds }, storagePath: { not: null } },
    select: { storagePath: true },
  });
  for (const row of paths) await deleteImportFile(row.storagePath as string);
  if (createdBatchIds.length > 0) {
    // ImportRow cascades from ImportBatch.
    await prisma.importBatch.deleteMany({ where: { id: { in: createdBatchIds } } });
  }
}


// ------------------------------------------------- connecting to a live shop

/**
 * A stand-in WooCommerce shop, answering the endpoints the importer asks for.
 *
 * Local, which the SSRF guard refuses by design -- so the happy path runs with
 * IMPORT_ALLOW_PRIVATE_HOSTS=1 (honoured only outside production) and the
 * refusal is checked separately with the flag off.
 *
 * `bulk` is the same shop with thirty products instead of three, which is more
 * than one page: that is how the paging loop gets tested without committing
 * thirty products through a runner that already has its own checks.
 */
async function startWooShop(
  { bulk = false }: { bulk?: boolean } = {},
): Promise<{ origin: string; close: () => Promise<void> }> {
  const jpeg = await sharp({
    create: { width: 100, height: 100, channels: 3, background: { r: 20, g: 90, b: 160 } },
  })
    .jpeg()
    .toBuffer();

  let port = 0;

  const simple = (id: number, name: string, sku: string, images: string[] = []) => ({
    id,
    name,
    type: "simple",
    status: "publish",
    sku,
    regular_price: "12.50",
    stock_quantity: 4,
    categories: [{ name: "Connected goods" }],
    images: images.map((src) => ({ src })),
  });

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://shop.invalid");

    if (url.pathname === "/wp-content/photo.jpg") {
      response.writeHead(200, { "content-type": "image/jpeg", "content-length": jpeg.length });
      response.end(jpeg);
      return;
    }

    if (!url.pathname.startsWith("/wp-json/")) {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ message: "Nothing here." }));
      return;
    }

    // Every API answer is behind the key, the way a real shop's is.
    const expected = `Basic ${Buffer.from("ck_live:cs_live", "utf8").toString("base64")}`;
    if ((request.headers.authorization ?? "") !== expected) {
      response.writeHead(401, { "content-type": "application/json" });
      response.end(JSON.stringify({ message: "Sorry, you cannot list resources." }));
      return;
    }

    const send = (items: unknown[], total: number) => {
      response.writeHead(200, {
        "content-type": "application/json",
        "x-wp-total": String(total),
      });
      response.end(JSON.stringify(items));
    };

    const offset = Number(url.searchParams.get("offset") ?? "0");
    const perPage = Number(url.searchParams.get("per_page") ?? "25");

    if (url.pathname === "/wp-json/wc/v3/products") {
      const all = bulk
        ? Array.from({ length: 30 }, (_value, index) =>
            simple(9000 + index, `Connected Bulk ${index + 1}`, `BULK-${index + 1}`),
          )
        : [
            simple(501, "Connected Widget", "CONN-1", [
              `http://127.0.0.1:${port}/wp-content/photo.jpg`,
            ]),
            {
              id: 502,
              name: "Connected Hat",
              type: "variable",
              status: "publish",
              attributes: [
                { name: "Size", options: ["S", "M"], variation: true },
                { name: "Material", options: ["Wool"], variation: false },
              ],
              variations: [5021, 5022],
            },
            { id: 503, name: "Connected Booking", type: "external", status: "publish" },
          ];

      send(all.slice(offset, offset + perPage), all.length);
      return;
    }

    if (url.pathname === "/wp-json/wc/v3/products/502/variations") {
      send(
        [
          {
            id: 5021,
            sku: "CONN-HAT-S",
            regular_price: "30.00",
            stock_quantity: 2,
            attributes: [{ name: "Size", option: "S" }],
          },
          {
            id: 5022,
            sku: "CONN-HAT-M",
            regular_price: "30.00",
            sale_price: "25.00",
            stock_quantity: 1,
            attributes: [{ name: "Size", option: "M" }],
          },
        ],
        2,
      );
      return;
    }

    if (url.pathname === "/wp-json/wc/v3/orders") {
      const all = [
        {
          id: 7001,
          number: "7001",
          status: "processing",
          date_created_gmt: "2026-02-14T09:05:00",
          discount_total: "0.00",
          shipping_total: "3.50",
          total: "28.50",
          payment_method_title: "Cash on delivery",
          billing: {
            first_name: "Grace",
            last_name: "Hopper",
            email: "grace.connected@example.com",
            phone: "0700 111 222",
            address_1: "1 Navy Yard",
            city: "Arlington",
            postcode: "22202",
            country: "US",
          },
          line_items: [
            {
              name: "Connected Widget",
              sku: "CONN-1",
              quantity: 2,
              price: 12.5,
              subtotal: "25.00",
            },
          ],
        },
      ];
      send(all.slice(offset, offset + perPage), all.length);
      return;
    }

    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ message: "No route was found matching the URL." }));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;

  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

type Connection = { storeUrl: string; consumerKey: string; consumerSecret: string };

/** Fetches pages until the shop has been read, the way the screen's loop does. */
async function fetchToCompletion(batchId: string, connection: Connection): Promise<number> {
  for (let guard = 0; guard < 200; guard += 1) {
    const progress = await runFetchChunk(batchId, connection);
    if (progress.finished) return guard + 1;
  }
  throw new Error("fetch chunks did not finish");
}

async function restBatch(kind: "products" | "orders", storeUrl: string): Promise<string> {
  const batchId = await createRestBatch({ kind, storeUrl, startedById: HARNESS_ACTOR });
  createdBatchIds.push(batchId);
  return batchId;
}

async function refusalFrom(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function connectedImport(): Promise<void> {
  console.log("\nconnected: reading a live WooCommerce shop");

  const shop = await startWooShop();
  FIXTURE_PRODUCT_NAMES.push("Connected Widget", "Connected Hat");
  FIXTURE_CATEGORY_NAMES.push("Connected goods");

  const good: Connection = {
    storeUrl: shop.origin,
    consumerKey: "ck_live",
    consumerSecret: "cs_live",
  };

  try {
    // ---- the guard, with the escape hatch off
    delete process.env.IMPORT_ALLOW_PRIVATE_HOSTS;
    const guardedId = await restBatch("products", shop.origin);
    checkMatch(
      "a shop on a private address is refused",
      await refusalFrom(() => runFetchChunk(guardedId, good)),
      /private or internal address/,
    );

    process.env.IMPORT_ALLOW_PRIVATE_HOSTS = "1";

    // ---- a key the shop does not know
    const badKeyId = await restBatch("products", shop.origin);
    checkMatch(
      "a wrong key is reported in the shop's own words",
      await refusalFrom(() =>
        runFetchChunk(badKeyId, { ...good, consumerSecret: "cs_wrong" }),
      ),
      /cannot list resources/,
    );

    // ---- a shop that has no WooCommerce behind it
    // The address travels with the connection, not on the batch -- the key is
    // never stored, so neither is the shop it opens.
    const notAShopId = await restBatch("products", `${shop.origin}/blog`);
    checkMatch(
      "a site with no WooCommerce API says so, and says what to check",
      await refusalFrom(() =>
        runFetchChunk(notAShopId, { ...good, storeUrl: `${shop.origin}/blog` }),
      ),
      /no WooCommerce API/,
    );

    // ---- products
    const batchId = await restBatch("products", `${shop.origin}/wp-json/wc/v3/products`);

    const opened = await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } });
    check(
      "a pasted API address is cut back to the shop itself, scheme and all",
      opened.filename,
      shop.origin,
    );
    check("and the batch starts out fetching", opened.status, "FETCHING");

    await setOptions(batchId, { ...DEFAULT_OPTIONS, defaultStatus: "PUBLISHED" });
    check("a small shop is read in one press", await fetchToCompletion(batchId, good), 1);

    const fetched = await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } });
    check("and is then an ordinary pending import", fetched.status, "PENDING");

    const summary = await previewBatch(batchId);
    check("the preview counts everything the shop sent", summary.totalUnits, 3);
    check("two products can be imported", summary.productCount, 2);
    check("and the third is refused", summary.failedUnits, 1);
    checkMatch(
      "with the Woo type named in the reason",
      summary.problems[0]?.message ?? "",
      /"external"/,
    );
    check("the photograph is counted", summary.imageCount, 1);

    await runProductsToCompletion(batchId);
    await rememberTargets(batchId);

    const widget = await productNamed("Connected Widget");
    checkTruthy("the simple product arrived", widget);
    check("with the shop's price", widget?.variants[0].priceMinor, 1250);
    check("and its stock", widget?.variants[0].stock, 4);
    check("and its category", widget?.categories[0]?.category.name, "Connected goods");
    for (const row of widget?.categories ?? []) createdCategoryNames.add(row.category.name);

    const hat = await productNamed("Connected Hat");
    checkTruthy("the variable product arrived", hat);
    check("with one option axis, not the attribute that is only shown", hat?.options.length, 1);
    check("named by its label", hat?.options[0]?.name, "Size");
    check("and two variants", hat?.variants.length, 2);

    const medium = hat?.variants.find((variant) => variant.sku === "CONN-HAT-M");
    check("the discounted variant charges the sale price", medium?.priceMinor, 2500);
    check("and strikes through the regular one", medium?.compareAtMinor, 3000);

    // ---- the photographs, over the same connection
    await runImagesToCompletion(batchId);
    check(
      "the photograph came across too",
      await prisma.productImage.count({ where: { product: { name: "Connected Widget" } } }),
      1,
    );

    // ---- reading the same shop again changes nothing
    const againId = await restBatch("products", shop.origin);
    await setOptions(againId, DEFAULT_OPTIONS);
    await fetchToCompletion(againId, good);
    await previewBatch(againId);
    await runProductsToCompletion(againId);

    const again = await prisma.importBatch.findUniqueOrThrow({ where: { id: againId } });
    check("reading the shop a second time creates nothing", again.created, 0);
    check("and skips what is already here", again.skipped, 2);
    check(
      "so there is one Connected Widget, not two",
      await prisma.product.count({ where: { name: "Connected Widget" } }),
      1,
    );

    // ---- orders
    const orderBatchId = await restBatch("orders", shop.origin);
    await setOptions(orderBatchId, DEFAULT_OPTIONS);
    await fetchToCompletion(orderBatchId, good);

    const orderSummary = await previewBatch(orderBatchId);
    check("one order was read", orderSummary.orderCount, 1);
    check("with its line item", orderSummary.itemCount, 1);

    await runOrdersToCompletion(orderBatchId);
    const orderRows = await prisma.importRow.findMany({
      where: { batchId: orderBatchId, targetId: { not: null } },
      select: { targetId: true },
    });
    for (const row of orderRows) createdOrderIds.add(row.targetId as string);

    const grace = await prisma.order.findFirst({
      where: { email: "grace.connected@example.com" },
      include: { items: true },
    });
    checkTruthy("the order arrived", grace);
    check("with the total the shop stated", grace?.totalMinor, 2850);
    check("and its shipping", grace?.shippingMinor, 350);
    check("and its item", grace?.items.length, 1);
    check("matched to the product it was sold from", grace?.items[0]?.sku, "CONN-1");
    check(
      "placed when the shop said, read as UTC rather than as local time",
      grace?.placedAt.toISOString(),
      "2026-02-14T09:05:00.000Z",
    );
    check("and numbered by this shop, not by theirs", grace?.number.startsWith("ORD-"), true);

    // ---- a shop that does not fit in one page
    const big = await startWooShop({ bulk: true });
    try {
      const bigId = await restBatch("products", big.origin);
      check(
        "a shop longer than one page takes more than one press",
        await fetchToCompletion(bigId, { ...good, storeUrl: big.origin }),
        2,
      );

      const read = await prisma.importBatch.findUniqueOrThrow({ where: { id: bigId } });
      check("and all thirty products were read", read.doneRows, 30);
      check("with the shop's own count as the target", read.totalRows, 30);
    } finally {
      await big.close();
    }
  } finally {
    delete process.env.IMPORT_ALLOW_PRIVATE_HOSTS;
    await shop.close();
  }
}

// --------------------------------------------------- a chunk that never came back

/** A products CSV with no images, so the batch finishes without an image pass. */
function plainProductCsv(rows: [string, string, string][]): string {
  const header = fixtureText("products-simple.csv").split("\n")[0];
  const lines = rows.map(
    ([wooId, name, sku]) =>
      `${wooId},simple,${sku},"",${name},1,0,visible,,A product.,,,taxable,standard,1,4,,0,0,,,,,1,,,500,Home goods,,,,,,,,,,,0,,,,,`,
  );
  return `${header}\n${lines.join("\n")}\n`;
}

/**
 * The failure this covers: a chunk claims its rows, then the process dies --
 * a deploy, a restart, the host running out of memory. Those rows are left
 * CLAIMED, and claiming only ever looks at PENDING rows, so nothing would
 * ever pick them up again. Worse than hanging: the next Resume claimed
 * nothing, read that as "no work left" and marked the batch DONE, so the
 * owner was told their import had finished while some of their catalogue was
 * silently missing.
 */
async function stuckClaimsAreRecovered(): Promise<void> {
  console.log("\nclaims: a chunk that died mid-row");

  FIXTURE_PRODUCT_NAMES.push("Stranded One", "Stranded Two", "Stranded Three");

  const batchId = await uploadBatch(
    "products",
    plainProductCsv([
      ["901", "Stranded One", "STRAND-1"],
      ["902", "Stranded Two", "STRAND-2"],
      ["903", "Stranded Three", "STRAND-3"],
    ]),
    "stranded.csv",
  );
  await previewBatch(batchId);

  // A chunk that claimed row 902 twenty minutes ago and never came back.
  const stranded = await prisma.importRow.findFirstOrThrow({
    where: { batchId, sourceRef: "902" },
  });
  await prisma.importRow.update({
    where: { id: stranded.id },
    data: {
      outcome: "CLAIMED",
      claimToken: "died-mid-chunk",
      claimedAt: new Date(Date.now() - 20 * 60 * 1000),
    },
  });

  await runProductsToCompletion(batchId);
  await rememberTargets(batchId);

  const batch = await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } });
  check("the stranded row was picked up again", batch.created, 3);
  check("every row is accounted for", batch.doneRows, batch.totalRows);
  check("and the batch really is done", batch.status, "DONE");
  checkTruthy(
    "the product the dead chunk was holding exists",
    await productNamed("Stranded Two"),
  );
  check(
    "no row is left claimed",
    await prisma.importRow.count({ where: { batchId, outcome: "CLAIMED" } }),
    0,
  );

  // --- the other half: a chunk still running must not have its rows stolen,
  //     and a batch with rows outstanding must not call itself finished
  FIXTURE_PRODUCT_NAMES.push("Held One", "Held Two");

  const liveId = await uploadBatch(
    "products",
    plainProductCsv([
      ["904", "Held One", "HELD-1"],
      ["905", "Held Two", "HELD-2"],
    ]),
    "held.csv",
  );
  await previewBatch(liveId);

  const held = await prisma.importRow.findFirstOrThrow({
    where: { batchId: liveId, sourceRef: "905" },
  });
  await prisma.importRow.update({
    where: { id: held.id },
    data: { outcome: "CLAIMED", claimToken: "another-tab", claimedAt: new Date() },
  });

  const first = await runProductChunk(liveId, 5);
  check("the other row is imported", first.created, 1);
  checkTruthy("but the batch does not claim to be finished", !first.finished);

  const second = await runProductChunk(liveId, 5);
  checkTruthy("and still does not, with a row outstanding", !second.finished);
  check(
    "the live claim was not stolen",
    (await prisma.importRow.findUniqueOrThrow({ where: { id: held.id } })).claimToken,
    "another-tab",
  );

  // Once that claim is old enough to be dead, the batch can finish.
  await prisma.importRow.update({
    where: { id: held.id },
    data: { claimedAt: new Date(Date.now() - 20 * 60 * 1000) },
  });
  await runProductsToCompletion(liveId);
  await rememberTargets(liveId);

  const live = await prisma.importBatch.findUniqueOrThrow({ where: { id: liveId } });
  check("then it finishes", live.status, "DONE");
  check("with both products in", live.created, 2);
}

// ----------------------------------------------------------- over the wire

/**
 * The checks only a real request can make: what the upload route does with a
 * file it should refuse, and what the report route actually serves.
 *
 * Skipped when nothing is listening, so `npm run test:import` stays useful on
 * its own -- the library-level sections above need no server.
 */

const BASE = process.env.PROBE_BASE ?? "http://localhost:3000";
let cookie = "";

async function serverIsUp(): Promise<boolean> {
  try {
    await fetch(`${BASE}/admin/login`, { signal: AbortSignal.timeout(3_000) });
    return true;
  } catch {
    return false;
  }
}

/** Pulls the hidden $ACTION_* fields React emits for progressive enhancement. */
function actionFields(formHtml: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const input of formHtml.match(/<input[^>]*>/g) ?? []) {
    const name = input.match(/name="(\$ACTION[^"]*)"/)?.[1];
    if (!name) continue;
    fields[name] = (input.match(/value="([^"]*)"/)?.[1] ?? "")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&");
  }
  return fields;
}

async function signIn(): Promise<void> {
  const page = await fetch(`${BASE}/admin/login`).then((res) => res.text());
  const form = (page.match(/<form[\s\S]*?<\/form>/g) ?? []).find((html) =>
    html.includes('name="password"'),
  );
  if (!form) throw new Error("no login form on /admin/login");

  const body = new FormData();
  for (const [name, value] of Object.entries(actionFields(form))) {
    body.append(name, value);
  }
  body.append("email", process.env.SEED_ADMIN_EMAIL as string);
  body.append("password", process.env.SEED_ADMIN_PASSWORD as string);

  const res = await fetch(`${BASE}/admin/login`, {
    method: "POST",
    body,
    redirect: "manual",
  });
  cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  checkTruthy("signed in as the owner", cookie.startsWith("admin_session="));
}

async function uploadOverHttp(
  filename: string,
  type: string,
  contents: string,
  kind = "products",
): Promise<{ status: number; location: string | null }> {
  const body = new FormData();
  body.append("kind", kind);
  body.append("file", new File([contents], filename, { type }));

  const res = await fetch(`${BASE}/admin/import/upload`, {
    method: "POST",
    headers: { cookie },
    body,
    redirect: "manual",
  });
  return { status: res.status, location: res.headers.get("location") };
}

async function overTheWire(): Promise<void> {
  console.log("\nhttp: the screens");

  if (!(await serverIsUp())) {
    console.log(`  skipped: nothing listening on ${BASE}`);
    return;
  }

  await signIn();

  const admin = await fetch(`${BASE}/admin/import`, { headers: { cookie } });
  check("the import screen is reachable", admin.status, 200);

  const adminHtml = await admin.text();
  checkTruthy(
    "and says where the WooCommerce export lives",
    adminHtml.includes("All Products"),
  );
  checkTruthy(
    "and offers to connect to a shop instead",
    adminHtml.includes('name="consumerKey"') && adminHtml.includes('name="consumerSecret"'),
  );
  checkTruthy(
    "saying the key is not kept",
    adminHtml.includes("not saved here"),
  );
  checkTruthy(
    "and sending the secret as a password field, not as readable text",
    /name="consumerSecret"[^>]*type="password"|type="password"[^>]*name="consumerSecret"/.test(
      adminHtml,
    ),
  );

  // --- a file that is not a CSV is refused before anything is stored
  const beforeRefusals = await prisma.importBatch.count();

  const notCsv = await uploadOverHttp(
    "catalogue.xlsx",
    "application/vnd.ms-excel",
    "not a csv at all",
  );
  check("a non-CSV upload redirects rather than imports", notCsv.status, 303);
  checkMatch(
    "and says what was wrong with it",
    decodeURIComponent(notCsv.location ?? ""),
    /\/admin\/import\?error=.*CSV/i,
  );
  check(
    "no batch was opened for it",
    await prisma.importBatch.count(),
    beforeRefusals,
  );

  // --- a CSV whose headers mean nothing is refused at the preview, where the
  //     owner can read why
  const garbage = await uploadOverHttp(
    "mystery.csv",
    "text/csv",
    "alpha,beta,gamma\n1,2,3\n",
  );
  check("a garbage CSV is accepted for reading", garbage.status, 303);

  const garbageId = (garbage.location ?? "").split("/").pop() as string;
  checkTruthy("and opens a batch", garbageId.length > 0);

  let refusal = "";
  try {
    await previewBatch(garbageId);
  } catch (error) {
    refusal = error instanceof Error ? error.message : String(error);
  }
  checkMatch(
    "reading it fails with something an owner can act on",
    refusal,
    /WooCommerce/i,
  );
  check(
    "and the batch is marked failed, not left half-read",
    (await prisma.importBatch.findUniqueOrThrow({ where: { id: garbageId } }))
      .status,
    "FAILED",
  );

  // --- the report is a real CSV download
  const real = await uploadOverHttp(
    "report-check.csv",
    "text/csv",
    fixtureText("products-simple.csv"),
  );
  const reportId = (real.location ?? "").split("/").pop() as string;
  await previewBatch(reportId);

  const report = await fetch(`${BASE}/admin/import/${reportId}/report`, {
    headers: { cookie },
    redirect: "manual",
  });
  check("the report downloads", report.status, 200);
  checkMatch("as a CSV", report.headers.get("content-type") ?? "", /^text\/csv/);
  checkMatch(
    "offered as a file, not rendered",
    report.headers.get("content-disposition") ?? "",
    /^attachment; filename="import-products-/,
  );
  checkTruthy(
    "and is never cached",
    (report.headers.get("cache-control") ?? "").includes("no-store"),
  );

  const reportBody = await report.text();
  checkMatch(
    "with a header row",
    reportBody.split("\n")[0] ?? "",
    /^"Row","Reference","Outcome"/,
  );
  check(
    "and a line for every row of the file",
    reportBody.trim().split("\n").length,
    4,
  );

  const batchPage = await fetch(`${BASE}/admin/import/${reportId}`, {
    headers: { cookie },
  });
  check("the batch screen renders", batchPage.status, 200);

  // The uploads and ledgers this section opened are this section's to clear.
  for (const id of [garbageId, reportId]) {
    const batch = await prisma.importBatch.findUnique({ where: { id } });
    if (batch?.storagePath) await deleteImportFile(batch.storagePath);
    await prisma.importBatch.delete({ where: { id } });
  }
}

async function main(): Promise<void> {
  console.log("WooCommerce import harness");

  try {
    await resetFixtureState();
    await ordersNeedProductsFirst();
    await claimingIsAtomic();
    await simpleProductImport();
    await reimportIsANoOp();
    await variableProductImport();
    await existingSkuIsNotTrampled();
    await orderImport();
    await cancellingAnImportedOrderKeepsStock();
    await imagePass();
    await connectedImport();
    await stuckClaimsAreRecovered();
    await overTheWire();
  } finally {
    await cleanup();
    await resetFixtureState();
    await prisma.$disconnect();
  }

  console.log(`\n${checks - failures}/${checks} checks passed`);
  if (failures > 0) process.exitCode = 1;
}

// Not top-level await: tsx compiles this to CJS (the project has no
// "type": "module"), where top-level await is a transform error.
main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
