import test from "node:test";
import assert from "node:assert/strict";
import { THEME_DEFAULTS, readableOn, themeCss } from "../../src/lib/theme-css.ts";

/**
 * The contrast rule, which decides the text colour of every primary button --
 * including, now, an "Add to cart" painted with one product's own title
 * colour. It is the one derivation in the theme whose failure is invisible to
 * the person configuring it: a shop owner picks a colour they like and only a
 * customer finds out the label on it cannot be read.
 */

const DARK = "#000000";
const LIGHT = "#ffffff";

test("dark colours take light text and light colours take dark text", () => {
  assert.equal(readableOn("#000000"), LIGHT);
  assert.equal(readableOn("#1c1917"), LIGHT); // the default button
  assert.equal(readableOn("#c2410c"), LIGHT); // the accent used on the shop

  assert.equal(readableOn("#ffffff"), DARK);
  assert.equal(readableOn("#f5f5f4"), DARK); // the default dark-mode button
  assert.equal(readableOn("#fde047"), DARK); // a pale yellow
});

test("a three-digit colour is read, not silently mistaken for dark", () => {
  // A product title colour may be stored as #rgb. Before it was expanded the
  // blue channel parsed as NaN, every comparison was false, and even white
  // came back as "light text on light" -- unreadable and hard to spot.
  assert.equal(readableOn("#fff"), DARK);
  assert.equal(readableOn("#ffe"), DARK);
  assert.equal(readableOn("#000"), LIGHT);
  assert.equal(readableOn("#f00"), LIGHT);

  // Shorthand and its expansion must agree, or the same colour would be
  // legible on one product and not on another.
  for (const [short, long] of [
    ["#fff", "#ffffff"],
    ["#000", "#000000"],
    ["#c40", "#cc4400"],
    ["#fe0", "#ffee00"],
    ["#09f", "#0099ff"],
  ]) {
    assert.equal(readableOn(short), readableOn(long), `${short} vs ${long}`);
  }
});

test("green weighs more than blue, as luminance not average", () => {
  // Pure blue is dark to the eye despite a high channel value, and pure green
  // is bright. An average of the channels would get both of these wrong.
  assert.equal(readableOn("#0000ff"), LIGHT);
  assert.equal(readableOn("#00ff00"), DARK);
});

test("the answer is always one of the two intended colours", () => {
  // Whatever it returns ends up in a style attribute; it must never be a
  // caller's string handed back.
  for (const hex of ["#000000", "#ffffff", "#808080", "#123456", "#abc"]) {
    assert.ok([DARK, LIGHT].includes(readableOn(hex)), hex);
  }
});

test("the default theme is the black press sheet on every device", () => {
  // The hero video is cut on pure black, so the storefront may not follow a
  // device set to light: one palette, no media query for the device to answer.
  const css = themeCss(THEME_DEFAULTS);
  assert.match(css, /color-scheme: dark;/);
  assert.match(css, /--background: #000000;/);
  assert.match(css, /--ui-radius: 0rem;/);
  assert.match(css, /--display-family: "Bricolage Grotesque"/);
  assert.doesNotMatch(css, /@media|data-theme/);
});
