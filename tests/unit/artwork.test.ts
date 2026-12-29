import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { inspectArtwork } from "../../src/lib/artwork.ts";

function picture(width = 40, height = 30) {
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 236, g: 0, b: 140, alpha: 0.5 },
    },
  });
}

test("the three accepted formats are recognised from their bytes", async () => {
  assert.deepEqual(await inspectArtwork(await picture().png().toBuffer()), {
    mime: "image/png",
    extension: "png",
    width: 40,
    height: 30,
  });
  assert.equal(
    (await inspectArtwork(await picture().jpeg().toBuffer())).mime,
    "image/jpeg",
  );
  assert.equal(
    (await inspectArtwork(await picture().webp().toBuffer())).extension,
    "webp",
  );
});

test("an image in a format the press does not take is refused", async () => {
  // Real images, so the decoder reads them fine: they are simply not on the list.
  await assert.rejects(
    () => picture().gif().toBuffer().then(inspectArtwork),
    /PNG, JPEG or WebP/,
  );
  await assert.rejects(
    () => picture().tiff().toBuffer().then(inspectArtwork),
    /PNG, JPEG or WebP/,
  );
});

test("an SVG is refused whatever it is called", async () => {
  // What a renamed logo.png holds. The decoder identifies it as SVG; the name
  // and the claimed type never come into it.
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>',
  );
  await assert.rejects(() => inspectArtwork(svg), /PNG, JPEG or WebP/);
});

test("bytes that are not an image at all are refused", async () => {
  await assert.rejects(
    () => inspectArtwork(Buffer.from("<html>not an image</html>")),
    /could not be read as an image/,
  );
  await assert.rejects(() => inspectArtwork(Buffer.alloc(0)), /could not be read/);
});

test("a photo stored on its side reports the size it is seen at", async () => {
  // EXIF orientation 6: stored 40 x 30, shown 30 x 40.
  const turned = await picture().jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const seen = await inspectArtwork(turned);
  assert.equal(seen.width, 30);
  assert.equal(seen.height, 40);
});
