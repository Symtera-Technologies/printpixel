import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

/**
 * Uploaded images are written to storage/uploads (OUTSIDE public/) and served
 * by the /media route handler.
 *
 * They deliberately do not live in public/: `next dev` watches that directory,
 * and on Windows the watcher's open handle makes a just-uploaded file
 * impossible to delete (EBUSY), silently leaking files on every delete. Keeping
 * uploads out of the watched tree also means the app does not depend on a
 * writable public/ directory.
 *
 * Everything that touches storage goes through this module, so moving to S3/R2
 * means rewriting these two functions and the /media route.
 */

const STORAGE_ROOT = path.join(process.cwd(), "storage", "uploads");

/**
 * The buckets uploads may be written to. A closed set, not a caller-supplied
 * string: the folder name becomes part of a filesystem path, so letting a
 * caller name it would be a traversal waiting to happen.
 *
 * Each bucket carries the longest edge worth storing. Category icons render at
 * ~96px and hero slides go full-bleed, so storing both at 1600px would waste
 * bytes on one and starve the other.
 */
const BUCKETS = {
  products: 1600,
  // The shop's own mark: shown at ~40px in the header and printed on a
  // packing slip, so 512 is generous and keeps a retina screen honest.
  brand: 512,
  // The logos of the brands the shop *stocks* -- a different thing from the
  // singular `brand` above, which is the shop's own. Same size: both are a
  // small mark drawn into a square.
  brands: 512,
  // The tab icon. Drawn at 16-32px and, on a phone home screen, up to 180,
  // so 256 covers every use with room for a retina tab.
  favicon: 256,
  hero: 2400,
  categories: 512,
  promo: 1600,
  // A shopper's artwork as the storefront draws it on a mockup. The press
  // works from the untouched original (savePrivateFile, below), so this copy
  // only has to look right on a screen.
  artwork: 1600,
} as const;

export type UploadBucket = keyof typeof BUCKETS;

/** Seeded placeholder images still live under public/uploads. */
const LEGACY_PUBLIC_ROOT = path.join(process.cwd(), "public", "uploads");

const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
]);

export class UploadError extends Error {}

/**
 * Re-encodes to WebP at a sane maximum size. Re-encoding is also a safety
 * measure: whatever the uploader claimed the file was, what lands on disk is
 * the output of an image decoder, not the original bytes.
 */
export async function saveUpload(
  file: File,
  bucket: UploadBucket,
): Promise<string> {
  return (await saveUploadSized(file, bucket)).path;
}

/**
 * What `saveUpload` saved, and how big it ended up.
 *
 * The dimensions are the encoder's, read back from what was written rather
 * than from the file that arrived: `saveImageBuffer` rotates by EXIF and
 * shrinks to the bucket's longest edge, so a portrait phone photo lands on
 * disk with its axes swapped and a 4000px banner lands smaller than it
 * started. A caller storing these to lay out a frame needs the numbers the
 * browser will actually load, not the ones the uploader had.
 */
export type SavedImage = { path: string; width: number; height: number };

export async function saveUploadSized(
  file: File,
  bucket: UploadBucket,
): Promise<SavedImage> {
  if (file.size === 0) {
    throw new UploadError("That file is empty.");
  }
  if (file.size > MAX_BYTES) {
    throw new UploadError("Images must be 8MB or smaller.");
  }
  if (!ALLOWED_TYPES.has(file.type)) {
    throw new UploadError("Upload a JPEG, PNG, WebP or AVIF image.");
  }

  return saveImageBufferSized(Buffer.from(await file.arrayBuffer()), bucket);
}

/**
 * The same re-encode, for bytes that never arrived as a `File`.
 *
 * The importer fetches images over HTTP and holds a Buffer, with no browser
 * File to speak of. It shares this path rather than growing a second one:
 * whatever the source claimed, what lands on disk is the output of an image
 * decoder, and there is exactly one place that is true.
 *
 * Note what is NOT checked here: size and declared MIME type. Those are
 * properties of an upload, and each caller bounds them in the way that suits
 * it -- `saveUpload` above from the File, and `fetchRemoteImage` by refusing
 * to read past its own cap.
 */
export async function saveImageBuffer(
  input: Buffer,
  bucket: UploadBucket,
): Promise<string> {
  return (await saveImageBufferSized(input, bucket)).path;
}

/** `saveImageBuffer`, reporting the size it wrote. See {@link SavedImage}. */
export async function saveImageBufferSized(
  input: Buffer,
  bucket: UploadBucket,
): Promise<SavedImage> {
  const edge = BUCKETS[bucket];
  const filename = `${randomUUID()}.webp`;
  const directory = path.join(STORAGE_ROOT, bucket);

  await mkdir(directory, { recursive: true });

  try {
    // toFile reports what the encoder actually wrote, which is why the
    // dimensions are taken from here rather than from the input metadata:
    // `fit: "inside"` means they differ for anything above the bucket's edge,
    // and `.rotate()` means they are swapped for a portrait phone photo.
    const written = await sharp(input)
      .rotate() // honour EXIF orientation before metadata is dropped
      .resize(edge, edge, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toFile(path.join(directory, filename));

    return {
      path: `/media/${bucket}/${filename}`,
      width: written.width,
      height: written.height,
    };
  } catch {
    throw new UploadError("That file could not be read as an image.");
  }
}

export function saveProductImage(file: File): Promise<string> {
  return saveUpload(file, "products");
}

/**
 * A second, independent copy of an image already on disk.
 *
 * Duplicating a product cannot simply reuse the original's path: deleting
 * either copy's image deletes the file, and the other product would be left
 * pointing at nothing. Returns null when the file cannot be read, which the
 * caller treats as "that image did not come along" rather than as a failure --
 * a duplicate with three of four pictures beats no duplicate at all.
 */
export async function copyStoredImage(
  publicPath: string,
  bucket: UploadBucket,
): Promise<string | null> {
  const resolved = resolveStored(publicPath);
  if (!resolved) return null;

  try {
    return await saveImageBuffer(await readFile(resolved), bucket);
  } catch {
    return null;
  }
}

/**
 * Maps a stored public path back to a file on disk, refusing anything that
 * escapes its root. Returns null for a path we do not own.
 */
/**
 * The pixel size of an image already on disk, or null if it cannot be read.
 *
 * For slides stored before the size was recorded. Without this, "Match the
 * image" would quietly fall back to a preset for every existing banner and
 * the only way to fix it would be to upload the same file again; with it,
 * saving the slide is enough. Returns null rather than throwing because a
 * missing measurement is a shrug -- the caller already has a fallback, and a
 * banner whose file has gone is not a reason to refuse an edit to its text.
 */
export async function measureStoredImage(
  publicPath: string,
): Promise<{ width: number; height: number } | null> {
  const resolved = resolveStored(publicPath);
  if (!resolved) return null;

  try {
    const { width, height } = await sharp(resolved).metadata();
    return width && height ? { width, height } : null;
  } catch {
    return null;
  }
}

function resolveStored(publicPath: string): string | null {
  const roots: [string, string][] = [
    ["/media/", STORAGE_ROOT],
    ["/uploads/", LEGACY_PUBLIC_ROOT],
  ];

  for (const [prefix, root] of roots) {
    if (!publicPath.startsWith(prefix)) continue;

    const relative = publicPath.slice(prefix.length);
    if (relative.includes("\0")) return null;

    const resolved = path.resolve(root, relative);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) return null;
    return resolved;
  }

  return null;
}

export function resolveMediaPath(segments: string[]): string | null {
  return resolveStored(`/media/${segments.join("/")}`);
}

/**
 * Deletes a stored image. A missing file is not an error -- the database row is
 * what mattered -- but anything else is logged rather than swallowed, because a
 * leaked file is otherwise invisible.
 */
export async function deleteUploadedImage(publicPath: string): Promise<void> {
  const resolved = resolveStored(publicPath);
  if (!resolved) return;
  await removeFile(resolved, publicPath);
}

async function removeFile(resolved: string, label: string): Promise<void> {
  // On Windows an open handle anywhere on the machine -- an antivirus scanner
  // mid-scan is the usual one -- makes unlink fail with EBUSY/EPERM for a
  // moment. One short retry turns that from a leaked file into a pause.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await unlink(resolved);
      return;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "ENOENT") return;
      if ((code === "EBUSY" || code === "EPERM") && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 120));
        continue;
      }
      console.error(`Could not delete upload ${label}: ${code}`, error);
      return;
    }
  }
}

// ------------------------------------------------------------ private files

/**
 * Files that are kept but never served: the untouched artwork a shopper sent
 * for the press.
 *
 * A sibling of uploads/, not a folder inside it. /media resolves every URL
 * against STORAGE_ROOT and refuses whatever escapes it, so no address can name
 * a file in here whatever it is called -- which a bucket inside uploads/ with
 * "do not link to it" could never promise. They are read back by one caller,
 * the admin's download, behind its own session check.
 */
const PRIVATE_ROOT = path.join(process.cwd(), "storage", "originals");

/**
 * Writes the bytes exactly as they arrived and returns the name to store.
 *
 * The extension comes from the caller's closed list (what the decoder said the
 * file is), never from the uploaded file's own name.
 */
export async function savePrivateFile(
  bytes: Buffer,
  extension: string,
): Promise<string> {
  const name = `${randomUUID()}.${extension}`;
  await mkdir(PRIVATE_ROOT, { recursive: true });
  await writeFile(path.join(PRIVATE_ROOT, name), bytes, { flag: "wx" });
  return name;
}

/** Where a private file is on disk. */
export function privateFilePath(name: string): string {
  // basename: whatever a row holds, the answer cannot leave the folder.
  return path.join(PRIVATE_ROOT, path.basename(name));
}

export function deletePrivateFile(name: string): Promise<void> {
  return removeFile(privateFilePath(name), name);
}
