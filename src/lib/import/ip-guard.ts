/**
 * Which IP addresses this server may be told to connect to.
 *
 * The importer fetches product images from URLs that came out of somebody's
 * CSV file, which is to say from a stranger. A server that will fetch any URL
 * it is handed is a Server-Side Request Forgery hole: `http://169.254.169.254/`
 * is the cloud metadata service, `http://127.0.0.1:3306/` is this shop's own
 * database, and both are reachable from here and from nowhere on the internet.
 *
 * Pure and synchronous, with no DNS of its own: callers resolve the hostname
 * and pass every address it answered with, and re-check after every redirect.
 * Blocking on hostname alone is the classic bypass -- a name that resolves to
 * a public address on the first lookup and to 127.0.0.1 on the second, or a
 * redirect from a public host to a private one.
 */

/** Anything we cannot confidently classify is refused, not allowed. */
export function isBlockedAddress(address: string): boolean {
  const value = address.trim().toLowerCase();
  if (value === "") return true;

  // An IPv4-mapped IPv6 address (::ffff:10.0.0.1) reaches the same host as the
  // IPv4 form, so it is judged as the IPv4 form.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (mapped) return isBlockedIpv4(mapped[1]);

  if (value.includes(":")) return isBlockedIpv6(value);
  return isBlockedIpv4(value);
}

function isBlockedIpv4(address: string): boolean {
  const parts = address.split(".");
  if (parts.length !== 4) return true;

  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return true;

    const octet = Number(part);
    if (octet > 255) return true;
    octets.push(octet);
  }

  const [first, second] = octets;

  if (first === 0) return true; // "this network", and 0.0.0.0
  if (first === 10) return true; // private
  if (first === 127) return true; // loopback
  if (first === 169 && second === 254) return true; // link-local, incl. metadata
  if (first === 172 && second >= 16 && second <= 31) return true; // private
  if (first === 192 && second === 168) return true; // private
  if (first === 192 && second === 0) return true; // IETF protocol assignments
  if (first === 100 && second >= 64 && second <= 127) return true; // carrier-grade NAT
  if (first === 198 && (second === 18 || second === 19)) return true; // benchmarking
  if (first >= 224) return true; // multicast, reserved, broadcast

  return false;
}

function isBlockedIpv6(address: string): boolean {
  // Expand "::" so every group can be inspected.
  const groups = expandIpv6(address);
  if (!groups) return true;

  if (groups.every((group) => group === 0)) return true; // ::
  if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) return true; // ::1

  const [first] = groups;
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast

  return false;
}

/** Sixteen-bit groups, or null when the literal is not an address. */
function expandIpv6(address: string): number[] | null {
  const halves = address.split("::");
  if (halves.length > 2) return null;

  const parse = (text: string): number[] | null => {
    if (text === "") return [];

    const groups: number[] = [];
    for (const part of text.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      groups.push(Number.parseInt(part, 16));
    }
    return groups;
  };

  const head = parse(halves[0]);
  if (head === null) return null;

  if (halves.length === 1) return head.length === 8 ? head : null;

  const tail = parse(halves[1]);
  if (tail === null) return null;

  const gap = 8 - head.length - tail.length;
  if (gap < 1) return null;

  return [...head, ...Array<number>(gap).fill(0), ...tail];
}
