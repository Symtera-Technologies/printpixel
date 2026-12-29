import test from "node:test";
import assert from "node:assert/strict";
import {
  descriptionToHtml,
  isRichTextEmpty,
  looksLikeHtml,
  richTextToPlain,
  sanitizeRichText,
} from "../../src/lib/rich-text.ts";

// --------------------------------------------------------------- it keeps work

test("a WooCommerce benefits table survives intact", () => {
  const html = sanitizeRichText(
    "<h3>Key Benefits</h3><table><thead><tr><th scope=\"col\">Key Benefit</th>" +
      "<th scope=\"col\">How It Helps You</th></tr></thead><tbody>" +
      "<tr><td>Strengthens Nails</td><td>Biotin helps nail strength.</td></tr>" +
      "</tbody></table>",
  );
  assert.match(html, /<h3>Key Benefits<\/h3>/);
  assert.match(html, /<table>/);
  assert.match(html, /<th scope="col">Key Benefit<\/th>/);
  assert.match(html, /<td>Strengthens Nails<\/td>/);
});

test("headings, emphasis and lists are kept", () => {
  const html = sanitizeRichText(
    "<h2>Why</h2><p><strong>Bold</strong> and <em>italic</em></p><ul><li>One</li><li>Two</li></ul>",
  );
  assert.match(html, /<h2>Why<\/h2>/);
  assert.match(html, /<strong>Bold<\/strong>/);
  assert.match(html, /<em>italic<\/em>/);
  assert.match(html, /<ul><li>One<\/li><li>Two<\/li><\/ul>/);
});

test("colspan and rowspan are kept, as numbers", () => {
  const html = sanitizeRichText('<table><tr><td colspan="2" rowspan="3">x</td></tr></table>');
  assert.match(html, /colspan="2"/);
  assert.match(html, /rowspan="3"/);
});

test("entities and emoji come through as characters", () => {
  // "&" is re-escaped on the way out: the result is HTML, not text.
  assert.equal(
    sanitizeRichText("<p>Vitamin&nbsp;C &amp; Biotin &rsquo;s</p>"),
    "<p>Vitamin C &amp;amp; Biotin ’s</p>".replace("&amp;amp;", "&amp;"),
  );
  assert.equal(sanitizeRichText("<p>✅ Brightens</p>"), "<p>✅ Brightens</p>");
});

// ------------------------------------------------------------- it refuses code

test("a script tag is dropped WITH its contents", () => {
  const html = sanitizeRichText('<p>Safe</p><script>alert("xss")</script>');
  assert.equal(html, "<p>Safe</p>");
  assert.equal(html.includes("alert"), false);
});

test("a style tag is dropped with its contents, so CSS cannot cover the page", () => {
  const html = sanitizeRichText("<style>body{display:none}</style><p>Hi</p>");
  assert.equal(html, "<p>Hi</p>");
  assert.equal(html.includes("display"), false);
});

test("an event handler attribute cannot survive", () => {
  for (const input of [
    '<p onclick="steal()">x</p>',
    '<img src="https://e.test/a.png" onerror="steal()">',
    '<div onmouseover=steal()>x</div>',
    '<a href="https://e.test" OnClIcK="steal()">x</a>',
  ]) {
    const html = sanitizeRichText(input);
    assert.equal(/on[a-z]+=/i.test(html), false, `handler survived: ${input} -> ${html}`);
    assert.equal(html.includes("steal"), false, `payload survived: ${input} -> ${html}`);
  }
});

test("a clipboard's leading meta tag does not swallow the paste", () => {
  // What a browser actually puts on the clipboard when a table is copied off
  // a web page. The meta is a void element, so waiting for </meta> ate the
  // table and left an empty description.
  const html = sanitizeRichText(
    '<meta charset="utf-8"><table><tr><td>Size</td><td>UK 4-6</td></tr></table>',
  );

  assert.match(html, /<table><tr><td>Size<\/td><td>UK 4-6<\/td><\/tr><\/table>/);
});

test("the other void tags that are dropped do not swallow what follows", () => {
  for (const tag of ["<link rel=stylesheet href=x.css>", "<base href=/>", "<input value=x>"]) {
    assert.match(sanitizeRichText(`${tag}<p>Kept</p>`), /<p>Kept<\/p>/, tag);
  }
});

test("a non-void dropped tag still takes its contents with it", () => {
  // The flip side: <title> and <head> are not void, and their text must not
  // land in the description.
  assert.equal(sanitizeRichText("<title>Tab name</title><p>Body</p>"), "<p>Body</p>");
  assert.match(sanitizeRichText("<textarea>junk</textarea><p>Body</p>"), /^<p>Body<\/p>$/);
});

test("a style attribute is stripped even on an allowed tag", () => {
  const html = sanitizeRichText('<p style="position:fixed;inset:0;z-index:99">x</p>');
  assert.equal(html, "<p>x</p>");
});

test("a javascript: URL is refused, however it is spelled", () => {
  for (const href of [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "java\tscript:alert(1)",
    "java&#09;script:alert(1)",
    " javascript:alert(1)",
    "\u0001javascript:alert(1)",
    "vbscript:msgbox(1)",
    "data:text/html;base64,PHNjcmlwdD4=",
  ]) {
    const html = sanitizeRichText(`<a href="${href}">click</a>`);
    assert.equal(html.includes("href"), false, `href survived: ${href} -> ${html}`);
    assert.match(html, /click/, "the link text should still be there");
  }
});

test("an iframe is dropped with its contents", () => {
  assert.equal(sanitizeRichText('<iframe src="https://evil.test"></iframe><p>x</p>'), "<p>x</p>");
});

test("a form and its controls cannot be injected", () => {
  const html = sanitizeRichText(
    '<form action="https://evil.test"><input name="card"><button>Pay</button></form><p>x</p>',
  );
  assert.equal(html.includes("<form"), false);
  assert.equal(html.includes("<input"), false);
  assert.equal(html.includes("<button"), false);
  assert.match(html, /<p>x<\/p>/);
});

test("an svg payload is dropped with its contents", () => {
  const html = sanitizeRichText('<svg><script>alert(1)</script></svg><p>x</p>');
  assert.equal(html.includes("alert"), false);
  assert.match(html, /<p>x<\/p>/);
});

test("a comment cannot be used to smuggle markup", () => {
  const html = sanitizeRichText("<!-- <script>alert(1)</script> --><p>x</p>");
  assert.equal(html.includes("alert"), false);
  assert.match(html, /<p>x<\/p>/);
});

test("an unknown tag is dropped but its text is kept", () => {
  assert.equal(sanitizeRichText("<marquee>Hello</marquee>"), "Hello");
  assert.equal(sanitizeRichText("<h1>Big</h1>"), "Big");
});

test("a stray or crossed closing tag cannot break out of the container", () => {
  assert.equal(sanitizeRichText("</p></div>text"), "text");
  const html = sanitizeRichText("<strong><em>both</strong></em>");
  assert.equal(html, "<strong><em>both</em></strong>");
});

test("an unclosed tag is closed for us", () => {
  assert.equal(sanitizeRichText("<p>one<p>two"), "<p>one<p>two</p></p>");
  assert.equal(sanitizeRichText("<table><tr><td>x"), "<table><tr><td>x</td></tr></table>");
});

test("a mangled tag cannot emit an element or a handler", () => {
  // A payload may survive as escaped TEXT -- that is inert, and is the point
  // of escaping. What must never survive is an element or an attribute.
  for (const input of [
    '<img src="x"<script>alert(1)</script>',
    "<<script>alert(1)//<<",
    "<p<p>x",
    '<img src=x onerror=alert(1)//>',
    '<a href="x" href="javascript:alert(1)">y</a>',
  ]) {
    const html = sanitizeRichText(input);
    assert.equal(/<script/i.test(html), false, `script element survived: ${input} -> ${html}`);
    assert.equal(/\son[a-z]+\s*=/i.test(html), false, `handler survived: ${input} -> ${html}`);
    assert.equal(/javascript:/i.test(html), false, `scheme survived: ${input} -> ${html}`);
  }
});

test("output never contains an unescaped angle bracket from text", () => {
  const html = sanitizeRichText("<p>5 < 6 and 7 > 6</p>");
  assert.equal(html, "<p>5 &lt; 6 and 7 &gt; 6</p>");
});

// ------------------------------------------------------------------- the links

test("an external link is given target and rel", () => {
  const html = sanitizeRichText('<a href="https://example.test/x">x</a>');
  assert.match(html, /target="_blank"/);
  assert.match(html, /rel="noopener nofollow ugc"/);
});

test("an internal link keeps no target", () => {
  const html = sanitizeRichText('<a href="/products/thing">x</a>');
  assert.match(html, /href="\/products\/thing"/);
    assert.equal(html.includes("target"), false);
});

test("mailto and tel are allowed in href but not in img src", () => {
  assert.match(sanitizeRichText('<a href="mailto:a@b.test">mail</a>'), /href="mailto:a@b\.test"/);
  assert.match(sanitizeRichText('<a href="tel:+92300">call</a>'), /href="tel:\+92300"/);
  assert.equal(sanitizeRichText('<img src="mailto:a@b.test">').includes("src"), false);
});

test("an image keeps its src and is made lazy", () => {
  const html = sanitizeRichText('<img src="https://old.test/a.png" alt="A">');
  assert.match(html, /src="https:\/\/old\.test\/a\.png"/);
  assert.match(html, /alt="A"/);
  assert.match(html, /loading="lazy"/);
});

test("an absurd width is dropped rather than rendered", () => {
  assert.equal(sanitizeRichText('<img src="https://e.test/a.png" width="999999">').includes("width"), false);
  assert.equal(sanitizeRichText('<img src="https://e.test/a.png" width="-5">').includes("width"), false);
});

// ----------------------------------------------------- plain text, old and new

test("plain text becomes paragraphs, and a blank line stays a break", () => {
  assert.equal(descriptionToHtml("One line"), "<p>One line</p>");
  assert.equal(descriptionToHtml("First\n\nSecond"), "<p>First</p><p>Second</p>");
  assert.equal(descriptionToHtml("First\nsame para"), "<p>First<br>same para</p>");
});

test("plain text with angle brackets is escaped, not parsed", () => {
  assert.equal(descriptionToHtml("5 < 6"), "<p>5 &lt; 6</p>");
});

test("markup is detected and sanitised instead of escaped", () => {
  assert.equal(descriptionToHtml("<p>Real <strong>markup</strong></p>"), "<p>Real <strong>markup</strong></p>");
  assert.equal(looksLikeHtml("plain words"), false);
  assert.equal(looksLikeHtml("<p>x</p>"), true);
});

test("an empty or missing description yields an empty string", () => {
  assert.equal(descriptionToHtml(null), "");
  assert.equal(descriptionToHtml(undefined), "");
  assert.equal(descriptionToHtml("   "), "");
  assert.equal(sanitizeRichText(""), "");
});

test("richTextToPlain flattens to words, with table cells kept apart", () => {
  assert.equal(
    richTextToPlain("<table><tr><td>Biotin</td><td>2500mcg</td></tr></table>"),
    "Biotin 2500mcg",
  );
  assert.equal(richTextToPlain("<h3>Title</h3><p>Body text</p>"), "Title Body text");
  assert.equal(richTextToPlain("<p>a</p><script>alert(1)</script>"), "a");
  assert.equal(richTextToPlain(null), "");
});

test("isRichTextEmpty sees through the leftovers an editor writes", () => {
  for (const blank of ["", "   ", "<p></p>", "<p>&nbsp;</p>", "<p><strong></strong></p>", "<div><br></div>"]) {
    assert.equal(isRichTextEmpty(blank), true, `should be empty: ${blank}`);
  }
  assert.equal(isRichTextEmpty(null), true);
  for (const real of ["<p>a</p>", "words", '<img src="https://e.test/a.png">', "<hr>"]) {
    assert.equal(isRichTextEmpty(real), false, `should not be empty: ${real}`);
  }
});

test("a description that is only an empty paragraph renders nothing", () => {
  assert.equal(descriptionToHtml("<p></p>"), "");
  assert.equal(descriptionToHtml("<p>&nbsp;</p>"), "");
});
