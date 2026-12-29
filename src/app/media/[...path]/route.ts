import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { resolveMediaPath } from "@/lib/uploads";

/**
 * Serves admin-uploaded images from storage/uploads, which sits outside
 * public/ (see src/lib/uploads.ts for why).
 *
 * Reading the filesystem asynchronously stops prerendering by itself, so this
 * handler runs at request time without any route config. Filenames are UUIDs
 * and never reused, so the response is safe to cache immutably.
 */

const CONTENT_TYPES: Record<string, string> = {
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".avif": "image/avif",
  // Only the seeded placeholders are SVG; the uploader rejects them.
  ".svg": "image/svg+xml",
};

function notFound(): Response {
  return new Response("Not found", { status: 404 });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path: segments } = await params;

  // resolveMediaPath refuses anything that escapes the storage root.
  const resolved = resolveMediaPath(segments);
  if (!resolved) return notFound();

  const contentType = CONTENT_TYPES[path.extname(resolved).toLowerCase()];
  if (!contentType) return notFound();

  try {
    const info = await stat(resolved);
    if (!info.isFile()) return notFound();

    const body = await readFile(resolved);
    return new Response(new Uint8Array(body), {
      headers: {
        "content-type": contentType,
        "content-length": String(info.size),
        "cache-control": "public, max-age=31536000, immutable",
        // An SVG served from our own origin could otherwise execute script in
        // the page's context, so forbid sniffing and any subresource it names.
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      },
    });
  } catch {
    return notFound();
  }
}
