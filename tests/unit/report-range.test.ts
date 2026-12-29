import test from "node:test";
import assert from "node:assert/strict";
import {
  percentChange,
  previousRange,
  resolveRange,
} from "../../src/lib/report-range.ts";

/**
 * The range picker decides which rows every report counts, so an off-by-one
 * here silently changes every number on the screen. `resolveRange` takes the
 * clock as an argument precisely so these boundaries can be asserted.
 */

// A Wednesday, mid-afternoon UTC, inside a month with 30 days before it.
const NOW = new Date("2026-11-18T14:32:07.000Z");
const iso = (date: Date | null) => (date === null ? null : date.toISOString());

test("the default range is the last 30 days, ending after today", () => {
  const range = resolveRange({}, NOW);
  assert.equal(range.preset, "30d");
  // Inclusive start 29 days back, exclusive end tomorrow: 30 whole days with
  // today counted. An end of "today" would drop every order placed today.
  assert.equal(iso(range.from), "2026-10-20T00:00:00.000Z");
  assert.equal(iso(range.to), "2026-11-19T00:00:00.000Z");
});

test("the range starts at midnight, not at the current time of day", () => {
  // Reading the clock straight would make "last 7 days" mean "the last 7x24
  // hours", and today's early orders would fall out of the window.
  const range = resolveRange({ range: "7d" }, NOW);
  assert.equal(iso(range.from), "2026-11-12T00:00:00.000Z");
  assert.equal(iso(range.to), "2026-11-19T00:00:00.000Z");
});

test("this month runs from the first, last month is the whole of it", () => {
  assert.equal(iso(resolveRange({ range: "month" }, NOW).from), "2026-11-01T00:00:00.000Z");

  const last = resolveRange({ range: "last-month" }, NOW);
  assert.equal(iso(last.from), "2026-10-01T00:00:00.000Z");
  // Ends where this month begins -- the only preset that does not run to today.
  assert.equal(iso(last.to), "2026-11-01T00:00:00.000Z");
});

test("all time has no start", () => {
  assert.equal(resolveRange({ range: "all" }, NOW).from, null);
});

test("a custom range includes its last day", () => {
  const range = resolveRange({ from: "2026-01-01", to: "2026-01-31" }, NOW);
  assert.equal(range.preset, "custom");
  assert.equal(iso(range.from), "2026-01-01T00:00:00.000Z");
  // Exclusive end is the 1st of February, or the 31st would be missing.
  assert.equal(iso(range.to), "2026-02-01T00:00:00.000Z");
});

test("rubbish in the query string falls back instead of throwing", () => {
  // A report is a read. A bad URL should show the default, not a stack trace.
  for (const params of [
    { range: "fortnight" },
    { from: "2026-01-01" }, // half a range
    { from: "not-a-date", to: "2026-01-31" },
    { from: "2026-02-31", to: "2026-03-01" }, // a day that does not exist
    { from: "2026-03-01", to: "2026-01-01" }, // backwards
  ]) {
    assert.equal(resolveRange(params, NOW).preset, "30d", JSON.stringify(params));
  }
});

test("the bucket widens with the range so the line stays readable", () => {
  // 30 daily points is a chart; 365 is a smear.
  assert.equal(resolveRange({ range: "7d" }, NOW).bucket, "day");
  assert.equal(resolveRange({ range: "90d" }, NOW).bucket, "day");
  assert.equal(resolveRange({ range: "year" }, NOW).bucket, "week");
  assert.equal(resolveRange({ range: "12m" }, NOW).bucket, "week");
  assert.equal(resolveRange({ range: "all" }, NOW).bucket, "month");
});

test("the period before is the same length and ends where this one starts", () => {
  const range = resolveRange({ range: "7d" }, NOW);
  const before = previousRange(range);
  assert.equal(iso(before?.to ?? null), iso(range.from));
  assert.equal(iso(before?.from ?? null), "2026-11-05T00:00:00.000Z");
  // All time has nothing before it.
  assert.equal(previousRange(resolveRange({ range: "all" }, NOW)), null);
});

test("a change is a whole percentage, and a rise from nothing is not one", () => {
  assert.equal(percentChange(150, 100), 50);
  assert.equal(percentChange(75, 100), -25);
  assert.equal(percentChange(100, 100), 0);
  assert.equal(percentChange(40, 0), null);
});
