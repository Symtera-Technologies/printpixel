import "server-only";
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Uploaded import files are written to storage/imports (OUTSIDE public/) and
 * are never served over HTTP at all -- unlike storage/uploads, which has a
 * /media route in front of it. Nothing but the importer ever reads one.
 *
 * Mirrors lib/uploads.ts deliberately: one root, one resolver that refuses
 * anything escaping it, and a delete that treats a missing file as success.
 * Moving to S3/R2 means rewriting these four functions and nothing else.
 */

const STORAGE_ROOT = path.join(process.cwd(), "storage", "imports");

/** The prefix a stored path carries, so a path we do not own is obvious. */
const PUBLIC_PREFIX = "storage/imports/";

/**
 * 25MB. A WooCommerce export of 5,000 products with full descriptions is
 * comfortably under 20MB; past this, the file is not a catalogue and the
 * parse would hold all of it in memory at once.
 */
const MAX_BYTES = 25 * 1024 * 1024;

export class ImportStorageError extends Error {}

/**
 * Writes an uploaded CSV and returns the path to record on the batch.
 *
 * The uploader's filename never reaches the filesystem: it is kept in the
 * database for the screen to show, and the file on disk is a uuid. A name is
 * attacker-controlled, and joining one to a path is how traversals happen.
 */
export async function saveImportFile(
  file: File,
): Promise<{ storagePath: string; bytes: number }> {
  if (file.size === 0) {
    throw new ImportStorageError("That file is empty.");
  }
  if (file.size > MAX_BYTES) {
    throw new ImportStorageError("Import files must be 25MB or smaller.");
  }
  if (!file.name.toLowerCase().endsWith(".csv")) {
    throw new ImportStorageError("Upload a .csv file.");
  }

  const filename = `${randomUUID()}.csv`;
  await mkdir(STORAGE_ROOT, { recursive: true });

  const bytes = Buffer.from(await file.arrayBuffer());
  await writeFile(path.join(STORAGE_ROOT, filename), bytes);

  return { storagePath: `${PUBLIC_PREFIX}${filename}`, bytes: bytes.byteLength };
}

/**
 * Opens the snapshot file a connected import fills as it fetches.
 *
 * One JSON object per line, appended. A connected import has no file of its
 * own, so it writes one: the fetch is paged over many requests and the pages
 * have to land somewhere that outlives the request that got them, and once
 * they have, every later step -- preview, chunked commit, resume, the report
 * -- is the same code the uploaded-file path runs.
 *
 * Appended rather than rewritten, because rewriting a growing file once per
 * page is quadratic: a shop of 5,000 products would rewrite ~500MB to store
 * 20MB.
 */
export async function createImportSnapshot(): Promise<string> {
  const filename = `${randomUUID()}.jsonl`;
  await mkdir(STORAGE_ROOT, { recursive: true });
  await writeFile(path.join(STORAGE_ROOT, filename), "");

  return `${PUBLIC_PREFIX}${filename}`;
}

/** Adds lines to a snapshot. Each must already be one line of JSON. */
export async function appendImportLines(
  storagePath: string,
  lines: string[],
): Promise<void> {
  if (lines.length === 0) return;

  const resolved = resolveStored(storagePath);
  if (!resolved) {
    throw new ImportStorageError("That import file is no longer available.");
  }

  await appendFile(resolved, `${lines.join("\n")}\n`, "utf8");
}

/**
 * Maps a stored path back to a file on disk, refusing anything that escapes
 * its root. Returns null for a path we do not own.
 */
function resolveStored(storagePath: string): string | null {
  const normalised = storagePath.replace(/\\/g, "/");
  if (!normalised.startsWith(PUBLIC_PREFIX)) return null;

  const relative = normalised.slice(PUBLIC_PREFIX.length);
  if (relative.length === 0 || relative.includes("\0")) return null;

  const resolved = path.resolve(STORAGE_ROOT, relative);
  if (resolved !== STORAGE_ROOT && !resolved.startsWith(STORAGE_ROOT + path.sep)) {
    return null;
  }
  return resolved;
}

/** The whole file as text. Throws rather than returning "" for a bad path. */
export async function readImportFile(storagePath: string): Promise<string> {
  const resolved = resolveStored(storagePath);
  if (!resolved) {
    throw new ImportStorageError("That import file is no longer available.");
  }

  try {
    return await readFile(resolved, "utf8");
  } catch {
    throw new ImportStorageError("That import file is no longer available.");
  }
}

/**
 * Deletes a stored file. A missing file is not an error -- the batch row is
 * what mattered -- and a path we do not own is ignored rather than thrown,
 * which is how deleteUploadedImage behaves for the same reason.
 */
export async function deleteImportFile(storagePath: string): Promise<void> {
  const resolved = resolveStored(storagePath);
  if (!resolved) return;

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
      console.error(`Could not delete import file ${storagePath}: ${code}`, error);
      return;
    }
  }
}
