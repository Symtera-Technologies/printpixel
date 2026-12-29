import "server-only";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import sharp, { type Metadata } from "sharp";
import { prisma } from "./prisma";
import {
  deletePrivateFile,
  deleteUploadedImage,
  privateFilePath,
  saveImageBuffer,
  savePrivateFile,
  UploadError,
} from "./uploads";
import { ARTWORK_FORMATS, ARTWORK_MAX_BYTES } from "./artwork-rules";
import { artworkContentType } from "./print-jobs";

export { ARTWORK_ACCEPT, ARTWORK_MAX_BYTES } from "./artwork-rules";

/**
 * A shopper's artwork: one upload, two files, one row.
 *
 * - The ORIGINAL is kept byte for byte, because that is what goes to press: a
 *   re-encode would throw away resolution and colour the printer needs. It is
 *   written where no URL can reach it (see savePrivateFile in lib/uploads.ts)
 *   and only the admin's download reads it back.
 * - The PREVIEW is a WebP the storefront draws on the mockup. It goes through
 *   the same decoder-and-re-encode path as every other upload, into its own
 *   bucket, and is served by /media like any product image.
 *
 * Anybody can post a file here -- there are no accounts -- so nothing about
 * the upload is believed. The format is whatever the decoder finds in the
 * bytes, the stored extension comes from that answer, and the name the
 * uploader gave the file is kept only as a label for the print room.
 */

const NOT_AN_IMAGE =
  "That file could not be read as an image. Upload a PNG, JPEG or WebP.";

/** The absolute path of an original on disk, for the admin's download. */
export function artworkOriginalFile(originalPath: string): string {
  return privateFilePath(originalPath);
}

/**
 * An original as a download, or null when its file is gone.
 *
 * The one place an original leaves the server, for the admin's two download
 * routes (an order's print, a quote's attachment). The caller has already
 * checked who is asking and found the row; the path comes from that row.
 */
export async function artworkDownload(
  artwork: { originalPath: string; mime: string },
  filename: string,
): Promise<Response | null> {
  const file = artworkOriginalFile(artwork.originalPath);
  let size: number;
  try {
    const info = await stat(file);
    if (!info.isFile()) return null;
    size = info.size;
  } catch {
    return null;
  }

  // Streamed, not read into memory: an original can be 15 MB and a morning's
  // jobs are downloaded one after another.
  return new Response(
    Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>,
    {
      headers: {
        "content-type": artworkContentType(artwork.mime),
        "content-length": String(size),
        // The name comes from artworkFileName(), which leaves letters, digits,
        // "-", "_" and one dot, so nothing in it can break out of the header.
        "content-disposition": `attachment; filename="${filename}"`,
        // A customer's file, behind a sign-in: never cached anywhere.
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    },
  );
}

export type InspectedArtwork = {
  mime: string;
  extension: string;
  width: number;
  height: number;
};

/**
 * What the bytes actually are, or a refusal.
 *
 * The decoder is asked; the file's claimed type and its extension are not.
 * That is the whole check: an SVG renamed to logo.png, or an HTML page sent as
 * image/jpeg, is identified as what it is and turned away.
 */
export async function inspectArtwork(bytes: Buffer): Promise<InspectedArtwork> {
  let meta: Metadata;
  try {
    meta = await sharp(bytes).metadata();
  } catch {
    throw new UploadError(NOT_AN_IMAGE);
  }

  const format = meta.format ?? "";
  if (!Object.hasOwn(ARTWORK_FORMATS, format)) {
    throw new UploadError(
      "Artwork has to be a PNG, JPEG or WebP image. Export it as one of those and upload it again.",
    );
  }

  // A phone photo is stored on its side with a note to turn it; the print
  // room wants the size of the picture as it will be seen.
  const { width, height } = meta.autoOrient ?? meta;
  return { ...ARTWORK_FORMATS[format], width, height };
}

/**
 * Stores one upload and returns its row.
 *
 * Throws UploadError, with a message meant for the shopper, when the file is
 * too big or is not one of the accepted images. If anything fails after a file
 * has been written, the files are removed again: a file with no row is
 * unreachable, and nothing would ever clear it.
 */
export async function saveArtwork(
  file: File,
): Promise<{ id: string; previewPath: string }> {
  if (file.size > ARTWORK_MAX_BYTES) {
    throw new UploadError(
      `Artwork files can be up to ${ARTWORK_MAX_BYTES / (1024 * 1024)} MB.`,
    );
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const seen = await inspectArtwork(bytes);

  // Making the preview decodes every pixel, so it is also the proof that the
  // whole file is an image and not just a convincing header.
  let previewPath: string;
  try {
    previewPath = await saveImageBuffer(bytes, "artwork");
  } catch {
    throw new UploadError(NOT_AN_IMAGE);
  }

  let originalPath: string | null = null;
  try {
    originalPath = await savePrivateFile(bytes, seen.extension);
    return await prisma.artwork.create({
      data: {
        originalPath,
        // A label for the print room, not a path: control characters and
        // slashes go, and it is cut to what the column holds.
        originalName:
          file.name
            .replace(/[\x00-\x1f\x7f/\x5c]+/g, " ")
            .trim()
            .slice(0, 180) || "artwork",
        mime: seen.mime,
        bytes: bytes.length,
        width: seen.width,
        height: seen.height,
        previewPath,
      },
      select: { id: true, previewPath: true },
    });
  } catch (error) {
    await deleteUploadedImage(previewPath);
    if (originalPath) await deletePrivateFile(originalPath);
    throw error;
  }
}

/** Removes artwork rows and both of each one's files. Returns how many. */
export async function deleteArtwork(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;

  const rows = await prisma.artwork.findMany({
    where: { id: { in: ids } },
    select: { id: true, originalPath: true, previewPath: true },
  });

  // Rows first, as everywhere else in this app: a failed unlink then leaves a
  // stray file and a log line, never a row pointing at nothing.
  await prisma.artwork.deleteMany({
    where: { id: { in: rows.map((row) => row.id) } },
  });
  for (const row of rows) {
    await deleteUploadedImage(row.previewPath);
    await deletePrivateFile(row.originalPath);
  }
  return rows.length;
}

/**
 * An upload is written before the cart line that will point at it, so for a
 * moment every new artwork is referenced by nothing. The sweep leaves anything
 * this young alone rather than racing an add-to-cart that is still running.
 */
const ORPHAN_GRACE_MS = 60 * 60 * 1000;

/**
 * Removes artwork that no cart line, order or quote request points at any
 * more: lines the shopper removed, and carts the housekeeping sweep cleared.
 *
 * Artwork an order points at is never touched, however old -- the order is the
 * record of what was printed. A reference is only ever created for a brand-new
 * upload or copied from a cart line to its order inside one transaction, so
 * something found unreferenced here cannot become referenced before it is
 * deleted.
 */
export async function sweepOrphanArtwork(): Promise<number> {
  const orphans = await prisma.artwork.findMany({
    where: {
      cartPrints: { none: {} },
      orderPrints: { none: {} },
      quotes: { none: {} },
      createdAt: { lt: new Date(Date.now() - ORPHAN_GRACE_MS) },
    },
    select: { id: true },
  });
  return deleteArtwork(orphans.map((row) => row.id));
}
