/**
 * The date range every report is read through.
 *
 * One parser, shared by the pages and by their CSV exports, so an export can
 * never cover a different span than the screen it was downloaded from.
 *
 * Everything here works in UTC. The database session is not UTC -- that has
 * already cost this project a five-hour sorting bug -- so a "day" is a UTC day
 * at both ends, and the SQL that buckets by day does its own conversion rather
 * than trusting the session.
 */

export const RANGE_PRESETS = [
  "7d",
  "30d",
  "90d",
  "12m",
  "month",
  "last-month",
  "year",
  "all",
] as const;

export type RangePreset = (typeof RANGE_PRESETS)[number];

export type ReportRange = {
  /** Inclusive start, at 00:00:00.000 UTC. Null only for the "all" preset. */
  from: Date | null;
  /** Exclusive end, at 00:00:00.000 UTC the day after the last day shown. */
  to: Date;
  /** What to call it on screen. */
  label: string;
  /** The preset that produced it, or "custom". */
  preset: RangePreset | "custom";
  /**
   * How wide one bucket of the trend line is.
   *
   * A year of daily points is 365 marks in 600 pixels, which is a smear; a
   * week of monthly points is one mark. The range picks the bucket so the
   * chart always has somewhere between about 7 and 90 of them.
   */
  bucket: "day" | "week" | "month";
};

const DAY_MS = 86_400_000;

/** Midnight UTC on the day the given instant falls in. */
function startOfUtcDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/** A `yyyy-mm-dd` string, or null if it is not one. */
function parseIsoDay(value: string | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  // Rejects 2026-02-31, which Date would roll forward into March.
  return parsed.toISOString().slice(0, 10) === value ? parsed : null;
}

function bucketFor(from: Date | null, to: Date): ReportRange["bucket"] {
  if (from === null) return "month";
  const days = Math.round((to.getTime() - from.getTime()) / DAY_MS);
  if (days <= 92) return "day";
  if (days <= 400) return "week";
  return "month";
}

function isPreset(value: string): value is RangePreset {
  return (RANGE_PRESETS as readonly string[]).includes(value);
}

const PRESET_LABELS: Record<RangePreset, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  "90d": "Last 90 days",
  "12m": "Last 12 months",
  month: "This month",
  "last-month": "Last month",
  year: "This year",
  all: "All time",
};

/**
 * Resolve `?range=`, or `?from=&to=`, into the span a report reads.
 *
 * `now` is a parameter rather than a call to the clock inside, because these
 * ranges are asserted in tests and a function that reads the clock cannot be
 * tested on a boundary.
 */
export function resolveRange(
  params: { range?: string; from?: string; to?: string },
  now: Date,
): ReportRange {
  const today = startOfUtcDay(now);
  // Exclusive, so "today" is included: everything placed up to the moment the
  // report is run counts, without a BETWEEN that silently drops today.
  const tomorrow = addDays(today, 1);

  const customFrom = parseIsoDay(params.from);
  const customTo = parseIsoDay(params.to);

  if (customFrom && customTo && customFrom <= customTo) {
    const to = addDays(customTo, 1);
    return {
      from: customFrom,
      to,
      label: `${params.from} to ${params.to}`,
      preset: "custom",
      bucket: bucketFor(customFrom, to),
    };
  }

  // A half-filled or backwards custom range falls back to the default rather
  // than erroring: a report is a read, and a bad query string should show
  // something sensible instead of a wall.
  const preset: RangePreset =
    params.range && isPreset(params.range) ? params.range : "30d";

  const from = (() => {
    switch (preset) {
      case "7d":
        return addDays(today, -6);
      case "30d":
        return addDays(today, -29);
      case "90d":
        return addDays(today, -89);
      case "12m":
        return new Date(
          Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 11, 1),
        );
      case "month":
        return new Date(
          Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1),
        );
      case "last-month":
        return new Date(
          Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1),
        );
      case "year":
        return new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
      case "all":
        return null;
    }
  })();

  // Last month is the only preset that does not run up to today.
  const to =
    preset === "last-month"
      ? new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))
      : tomorrow;

  return {
    from,
    to,
    label: PRESET_LABELS[preset],
    preset,
    bucket: bucketFor(from, to),
  };
}

/**
 * The span of the same length that ends where this one starts: what "up 12%
 * on the 30 days before" is measured against. Null for all time, which has
 * nothing before it.
 */
export function previousRange(range: ReportRange): ReportRange | null {
  if (range.from === null) return null;
  const length = range.to.getTime() - range.from.getTime();
  return {
    ...range,
    from: new Date(range.from.getTime() - length),
    to: range.from,
    label: "The period before",
    preset: "custom",
  };
}

/**
 * How far a figure moved from the period before, in whole per cent. Null when
 * there was nothing before: a rise from zero is not a percentage.
 */
export function percentChange(now: number, before: number): number | null {
  return before > 0 ? Math.round(((now - before) / before) * 100) : null;
}
