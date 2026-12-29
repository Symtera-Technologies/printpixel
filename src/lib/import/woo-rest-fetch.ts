import "server-only";
import { RemoteImageError, assertPublicHost } from "./fetch-image";

/**
 * Talks to a live WooCommerce shop over its REST API.
 *
 * The owner pastes their shop's address and a read-only key pair from
 * WooCommerce → Settings → Advanced → REST API, and this pages through
 * /wp-json/wc/v3/. Everything about *what the answers mean* lives in
 * woo-rest.ts; this module is the wire, and the two are separate so the
 * mapping can be unit-tested without a shop to point at.
 *
 * Two rules it does not bend:
 *
 * - **The key never goes in a URL.** Woo accepts credentials as query
 *   parameters and its own documentation suggests it, which puts a shop's
 *   secret into this server's access log, the shop's access log, and any proxy
 *   in between. It is sent as an Authorization header instead.
 * - **The address is checked before every hop**, by the same guard the image
 *   fetcher uses: a URL typed into an admin form is still a URL this server is
 *   being told to connect to. See ip-guard.ts.
 */

export class WooApiError extends Error {}

export type WooConnection = {
  /** The shop's address, as the owner typed it. */
  storeUrl: string;
  consumerKey: string;
  consumerSecret: string;
};

/** Woo's own ceiling on per_page is 100; this is deliberately well under it. */
export const FETCH_PAGE = 25;

const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 4;
const MAX_BYTES = 8 * 1024 * 1024;

/**
 * The shop's address as an API base, accepting whatever the owner pasted.
 *
 * People paste "example.com", "https://example.com/", and the full
 * "https://example.com/wp-json/wc/v3/products" they were looking at in a
 * browser. All three mean the same shop.
 */
export function apiBase(storeUrl: string): URL {
  const typed = storeUrl.trim();
  if (typed === "") throw new WooApiError("Enter the address of your WordPress shop.");

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    throw new WooApiError(`"${storeUrl}" is not a web address.`);
  }

  // Everything from /wp-json onwards is ours to decide, so a pasted API path
  // is cut back to the site root rather than doubled up.
  const root = url.pathname.replace(/\/wp-json(\/.*)?$/i, "");
  url.pathname = root.endsWith("/") ? root : `${root}/`;
  url.search = "";
  url.hash = "";
  return url;
}

function authHeader(connection: WooConnection): string {
  const pair = `${connection.consumerKey}:${connection.consumerSecret}`;
  return `Basic ${Buffer.from(pair, "utf8").toString("base64")}`;
}

/** Reads the body, refusing to buffer more than the cap. */
async function readCapped(response: Response, url: URL): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > MAX_BYTES) {
    throw new WooApiError(`${url.pathname} answered with more than 8MB of data.`);
  }

  const body = response.body;
  if (!body) return "";

  const chunks: Uint8Array[] = [];
  let total = 0;

  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;

    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      throw new WooApiError(`${url.pathname} answered with more than 8MB of data.`);
    }
    chunks.push(value);
  }

  return Buffer.concat(chunks).toString("utf8");
}

/**
 * What a shop says went wrong, when it says anything useful.
 *
 * Woo answers a bad key with a JSON body whose `message` is a sentence written
 * for a person -- "Sorry, you cannot list resources." -- and that sentence is
 * far more use to the owner than the status code.
 */
function wooMessage(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { message?: unknown };
    return typeof parsed.message === "string" && parsed.message.trim() !== ""
      ? parsed.message.trim()
      : null;
  } catch {
    return null;
  }
}

function explain(status: number, url: URL, body: string): WooApiError {
  const said = wooMessage(body);

  if (status === 401 || status === 403) {
    return new WooApiError(
      said ??
        "That shop refused the key. Check the consumer key and secret, and that the key has Read permission.",
    );
  }
  if (status === 404) {
    return new WooApiError(
      `${url.origin} has no WooCommerce API at /wp-json/wc/v3. Check the address, that WooCommerce is installed, and that permalinks are not set to "Plain".`,
    );
  }
  return new WooApiError(said ?? `${url.origin} answered ${status}.`);
}

/**
 * One page of a collection, plus how many there are in total.
 *
 * `total` is Woo's own X-WP-Total header. A shop whose security plugin strips
 * it reports -1, and the caller treats that as "keep going until a page comes
 * back short" rather than as "no items".
 */
export async function fetchWooList(
  connection: WooConnection,
  resource: string,
  query: Record<string, string>,
): Promise<{ items: unknown[]; total: number }> {
  const url = new URL(`wp-json/wc/v3/${resource}`, apiBase(connection.storeUrl));
  for (const [key, value] of Object.entries(query)) {
    url.searchParams.set(key, value);
  }

  let target = url;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    // The guard speaks in RemoteImageError; the importer speaks WooApiError,
    // and the owner only ever sees the sentence.
    try {
      await assertPublicHost(target, "A shop");
    } catch (error) {
      throw error instanceof RemoteImageError ? new WooApiError(error.message) : error;
    }

    let response: Response;
    try {
      response = await fetch(target, {
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          // A generic client name: whose shop this is, is not this server's to
          // announce to somebody else's host.
          "user-agent": "storefront-importer",
          accept: "application/json",
          authorization: authHeader(connection),
        },
      });
    } catch (error) {
      const reason =
        error instanceof Error && error.name === "TimeoutError"
          ? "took longer than 20 seconds to answer"
          : "could not be reached";
      throw new WooApiError(`${target.origin} ${reason}.`);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel();

      if (!location) {
        throw new WooApiError(`${target.origin} redirected without saying where.`);
      }
      try {
        target = new URL(location, target);
      } catch {
        throw new WooApiError(`${target.origin} redirected to an address that is not a URL.`);
      }
      continue;
    }

    const body = await readCapped(response, target);
    if (!response.ok) throw explain(response.status, target, body);

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new WooApiError(
        `${target.origin} answered with something that is not JSON. A security or caching plugin in front of /wp-json is the usual cause.`,
      );
    }

    if (!Array.isArray(parsed)) {
      throw new WooApiError(`${target.origin} answered with a single item where a list was asked for.`);
    }

    const header = response.headers.get("x-wp-total");
    const total = header === null ? -1 : Number.parseInt(header, 10);

    return { items: parsed, total: Number.isFinite(total) ? total : -1 };
  }

  throw new WooApiError(`${url.origin} redirected more than ${MAX_REDIRECTS} times.`);
}
