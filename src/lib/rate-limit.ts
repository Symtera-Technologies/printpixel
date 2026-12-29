import "server-only";
import { headers } from "next/headers";

/**
 * A small fixed-window rate limiter, in memory.
 *
 * It exists for one job: the order lookup form takes an order number and a
 * contact detail, and without a limiter that pair can be guessed at machine
 * speed. Eight tries per ten minutes makes guessing useless while never
 * getting in the way of somebody who mistyped their email twice.
 *
 * Honest about what it is: the counters live in this process, so they reset on
 * restart and are not shared between instances. For a single-node shop that is
 * the whole threat model. If this ever runs behind more than one instance, the
 * counters belong in MySQL or Redis -- the call sites would not change.
 *
 * Equally honest about attribution: a budget is only as good as the key it is
 * counted against, so clientKey() below refuses to invent one. Every call site
 * carries at least one dimension the server derives (an order number, a typed
 * address, a session's customer id) rather than resting on a request header.
 */

type Window = { count: number; resetAt: number };

const windows = new Map<string, Window>();

/** Keeps the map from growing without bound on a long-running process. */
function sweep(now: number): void {
  if (windows.size < 500) return;
  for (const [key, window] of windows) {
    if (window.resetAt <= now) windows.delete(key);
  }
}

export type RateLimitResult = {
  allowed: boolean;
  /** Whole seconds until the window resets, for the message. */
  retryAfterSeconds: number;
};

export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
): RateLimitResult {
  const now = Date.now();
  sweep(now);

  const existing = windows.get(key);
  if (!existing || existing.resetAt <= now) {
    windows.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  // Clamped at limit + 1: past the limit the only question is "over budget",
  // and an unclamped counter on a refused request grows without bound inside
  // the window while telling us nothing we did not already know.
  if (existing.count <= limit) existing.count += 1;
  const retryAfterSeconds = Math.ceil((existing.resetAt - now) / 1000);
  return { allowed: existing.count <= limit, retryAfterSeconds };
}

/**
 * Forgets a window.
 *
 * For the one case where the counted attempts turn out to have been somebody
 * else's: an admin or member whose address was used for a run of guesses, who
 * then types their own password correctly, must not be left slowed down.
 *
 * Clearing only means anything because the paths that use it never refuse a
 * correct password on the strength of that window. A window consulted *before*
 * the comparison gates the correct password too, so the line that would clear
 * it is unreachable -- and the control becomes a lockout an attacker can aim
 * at a named account.
 */
export function resetRateLimit(key: string): void {
  windows.delete(key);
}

/**
 * How many proxies sit in front of this app, nearest last.
 *
 * `x-forwarded-for` is appended to, so its LEFT-most segment is always
 * whatever the caller typed, and Next only fills the header in from the socket
 * when the caller sent none at all -- a caller who does send one is never
 * corrected. Counting a quota against that value let the counted party choose
 * their own bucket, and aim one at somebody else's apparent address. The only
 * segment worth reading is the one our own nearest trusted proxy wrote,
 * counted from the right.
 *
 * Unset means zero means "no proxy", which is what both in-repo deployment
 * paths are (`next dev` and `next start` on the host).
 */
const TRUSTED_PROXY_HOPS = Number.parseInt(
  process.env.TRUSTED_PROXY_HOPS ?? "0",
  10,
);

/** Dotted-quad or hex-and-colon only; anything else is a caller being inventive. */
const ADDRESS = /^[0-9a-fA-F.:]{3,45}$/;

/**
 * Who to count against, or null when nobody can be identified.
 *
 * Returning null is the point. A caller we cannot attribute must not be given
 * a bucket they can rename at will, and must not be given one shared with
 * every other unattributed visitor either -- that is a site-wide lockout
 * waiting for the first script. Call sites pair this with a dimension the
 * server derives (the order number, the typed email), which is what actually
 * bounds guessing; see lookupOrderReceipt and signInMember.
 */
export async function clientKey(prefix: string): Promise<string | null> {
  if (!Number.isInteger(TRUSTED_PROXY_HOPS) || TRUSTED_PROXY_HOPS < 1) {
    return null;
  }

  const store = await headers();
  const chain = (store.get("x-forwarded-for") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");

  // The hop-th entry from the right is the address our nearest trusted proxy
  // observed; everything to its left the caller could have written.
  const hop = chain[chain.length - TRUSTED_PROXY_HOPS];
  return hop !== undefined && ADDRESS.test(hop) ? `${prefix}:${hop}` : null;
}

/**
 * Consults several budgets and returns the first that refuses.
 *
 * Every caller here has the same shape: one budget on a dimension the server
 * derives, and an optional wider one on the attributed caller when a trusted
 * proxy gave us one. Absent keys are skipped rather than collapsed into a
 * shared bucket.
 */
export function firstRefusal(
  budgets: Array<{ key: string | null; limit: number; windowMs: number }>,
): RateLimitResult | null {
  for (const budget of budgets) {
    if (budget.key === null) continue;
    const result = rateLimit(budget.key, budget.limit, budget.windowMs);
    if (!result.allowed) return result;
  }
  return null;
}
