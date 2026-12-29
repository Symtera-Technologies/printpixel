import test from "node:test";
import assert from "node:assert/strict";
import { parseCsv, splitWooList, wooLeafCategory } from "../../src/lib/csv.ts";

test("parses quoted fields with embedded commas and newlines", () => {
  assert.deepEqual(parseCsv('"a,b","c\nd"'), [["a,b", "c\nd"]]);
});

test("un-doubles quotes inside a quoted field", () => {
  assert.deepEqual(parseCsv('"he said ""hi"""'), [['he said "hi"']]);
});

test("strips a leading UTF-8 BOM from the first field", () => {
  assert.deepEqual(parseCsv("﻿ID,Type\r\n1,simple\r\n"), [
    ["ID", "Type"],
    ["1", "simple"],
  ]);
});

test("accepts CRLF and LF in the same file", () => {
  assert.deepEqual(parseCsv("a,b\r\nc,d\ne,f"), [
    ["a", "b"],
    ["c", "d"],
    ["e", "f"],
  ]);
});

test("ignores a trailing newline rather than emitting an empty row", () => {
  assert.deepEqual(parseCsv("a,b\r\n"), [["a", "b"]]);
});

test("keeps an empty field as an empty string", () => {
  assert.deepEqual(parseCsv("a,,b"), [["a", "", "b"]]);
});

test("splitWooList splits on commas but not on a backslash-escaped comma", () => {
  assert.deepEqual(splitWooList("Places\\, People, Cities"), [
    "Places, People",
    "Cities",
  ]);
});

test("wooLeafCategory takes the last level of a hierarchy", () => {
  assert.equal(wooLeafCategory("Home goods > Audio"), "Audio");
  assert.equal(wooLeafCategory("Audio"), "Audio");
});
