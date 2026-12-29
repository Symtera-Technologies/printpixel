import "server-only";
import { lookup } from "node:dns/promises";
import { isBlockedAddress } from "./ip-guard";

/**
 * Fetches one product image from the shop's old WordPress site.
 *
 * Every URL here came out of somebody's CSV file, so this is a server making
 * outbound requests to an address a stranger chose. The rules below exist to
 * stop that becoming a Server-Side Request Forgery hole -- see ip-guard.ts for
 * what is refused and why.
 *
 * Known residual risk, stated rather than hidden: the address is checked
 * before each request, but `fetch` resolves the hostname again itself, so a
 * name whose DNS answer changes between the two (DNS rebinding) is not fully
 * closed. Closing it means connecting to a pinned IP with a manual Host
 * header, which Node's fetch does not expose. For a file the admin uploaded,
 * naming a site the admin owns, the check-before-each-hop bar is the one worth
 * paying for; a shop that fetches from genuinely untrusted URLs would need an
 * egress proxy, not more code here.
 */

const MAX_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;

export class RemoteImageError extends Error {}

/**
 * Lets the test harness point the importer at a local fixture server.
 *
 * Gated on NODE_ENV so it cannot be switched on in production at all, rather
 * than merely being switched off there by default -- an env var somebody could
 * set on a live shop is not a safety mechanism.
 */
function privateHostsAllowed(): boolean {
  return (
    process.env.NODE_ENV !== "production" &&
    process.env.IMPORT_ALLOW_PRIVATE_HOSTS === "1"
  );
}

/**
 * Refuses a URL this server must not be told to connect to.
 *
 * Exported because the REST importer fetches from an address the owner typed,
 * which is the same risk as an address their file named -- and a second copy
 * of this check would be a second copy to forget to update. Throws
 * RemoteImageError whatever the caller is fetching; the word in the message is
 * the caller's to replace if it matters.
 */
export async function assertPublicHost(url: URL, what = "Images"): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new RemoteImageError(
      `${what} can only be fetched over http or https, not "${url.protocol.replace(":", "")}".`,
    );
  }
  if (privateHostsAllowed()) return;

  // Strip the brackets an IPv6 literal carries in a URL.
  const hostname = url.hostname.replace(/^\[|\]$/g, "");

  let addresses: { address: string }[];
  try {
    addresses = await lookup(hostname, { all: true });
  } catch {
    throw new RemoteImageError(`The address "${hostname}" could not be looked up.`);
  }

  // EVERY answer must be allowed: a name that resolves to one public and one
  // private address is a bypass, not a mixed result.
  if (addresses.length === 0 || addresses.some(({ address }) => isBlockedAddress(address))) {
    throw new RemoteImageError(
      `"${hostname}" resolves to a private or internal address, which this shop is not allowed to fetch from.`,
    );
  }
}

/** Reads the body, refusing to buffer more than the cap. */
async function readCapped(response: Response, url: URL): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > MAX_BYTES) {
    throw new RemoteImageError(`The image at ${url.href} is larger than 8MB.`);
  }

  const body = response.body;
  if (!body) throw new RemoteImageError(`The image at ${url.href} was empty.`);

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
      throw new RemoteImageError(`The image at ${url.href} is larger than 8MB.`);
    }
    chunks.push(value);
  }

  if (total === 0) throw new RemoteImageError(`The image at ${url.href} was empty.`);
  return Buffer.concat(chunks);
}

export async function fetchRemoteImage(rawUrl: string): Promise<Buffer> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new RemoteImageError(`"${rawUrl}" is not a web address.`);
  }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    // Re-checked on every hop. Guarding only the first address is the classic
    // bypass: a public URL that redirects to 127.0.0.1.
    await assertPublicHost(url);

    let response: Response;
    try {
      response = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          // A generic client name. The shop's own identity is not this
          // server's to announce to somebody else's host.
          "user-agent": "storefront-importer",
          accept: "image/*",
        },
      });
    } catch (error) {
      const reason = error instanceof Error && error.name === "TimeoutError"
        ? "took longer than 15 seconds"
        : "could not be reached";
      throw new RemoteImageError(`${url.href} ${reason}.`);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        throw new RemoteImageError(`${url.href} redirected without saying where.`);
      }

      await response.body?.cancel();
      try {
        url = new URL(location, url);
      } catch {
        throw new RemoteImageError(`${url.href} redirected to an address that is not a URL.`);
      }
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new RemoteImageError(`${url.href} answered ${response.status}.`);
    }

    // The content type is read but not trusted: saveImageBuffer re-encodes
    // through a decoder, and that decode is the real check.
    return readCapped(response, url);
  }

  throw new RemoteImageError(`${rawUrl} redirected more than ${MAX_REDIRECTS} times.`);
}
