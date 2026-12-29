import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { deleteUploadedImage, saveImageBuffer } from "../../src/lib/uploads.ts";

function diskPath(publicPath: string): string {
  return path.join(
    process.cwd(),
    "storage",
    "uploads",
    ...publicPath.split("/").slice(2),
  );
}

async function pngBuffer(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width, height, channels: 3,
      background: { r: 10, g: 120, b: 200 },
    },
  })
    .png()
    .toBuffer();
}

test("saveImageBuffer re-encodes to webp under the bucket's folder", async () => {
  const stored = await saveImageBuffer(await pngBuffer(40, 30), "products");

  assert.match(stored, /^\/media\/products\/[0-9a-f-]{36}\.webp$/);

  const written = await readFile(diskPath(stored));
  const meta = await sharp(written).metadata();
  assert.equal(meta.format, "webp");
  assert.equal(meta.width, 40);

  await deleteUploadedImage(stored);
});

test("saveImageBuffer shrinks an image past the bucket's longest edge", async () => {
  const stored = await saveImageBuffer(await pngBuffer(2400, 1200), "products");

  const meta = await sharp(await readFile(diskPath(stored))).metadata();
  // The products bucket stores at most 1600px on its longest edge.
  assert.equal(meta.width, 1600);
  assert.equal(meta.height, 800);

  await deleteUploadedImage(stored);
});

test("saveImageBuffer refuses bytes that are not an image", async () => {
  await assert.rejects(
    () => saveImageBuffer(Buffer.from("<html>not an image</html>"), "products"),
    /could not be read as an image/i,
  );
});
