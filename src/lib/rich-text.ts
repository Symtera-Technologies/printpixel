/**
 * Turning admin-authored and WooCommerce-imported markup into HTML this shop
 * is willing to put in front of a customer.
 *
 * A product description is the one place where somebody who is not a
 * developer needs real structure -- a benefits table, a heading, a list of
 * ingredients. The old WordPress shop had that, and flattening it to plain
 * text lost the tables entirely. So descriptions are stored as HTML.
 *
 * That makes this file a trust boundary, and it is built to be one:
 *
 *  - Nothing from the input is ever copied into the output verbatim. The
 *    markup is tokenised, and the result is REBUILT from an allowlist --
 *    tags, then attributes, then URL schemes. Text is escaped on the way out.
 *    A sanitiser that deletes known-bad patterns from a string it otherwise
 *    passes through is one novel encoding away from failing; this cannot
 *    pass through what it did not recognise.
 *  - `script`, `style`, `iframe` and friends are dropped WITH their contents.
 *    Dropping only the tag would leave the body as visible text, and in the
 *    case of `style` would leave CSS able to cover the page.
 *  - No `style`, no `class`, no `on*`. Event handlers are excluded by
 *    construction, since attributes are allowlisted per tag rather than
 *    filtered. `style` is excluded because `position: fixed` over a Buy
 *    button is a real attack, not a formatting choice.
 *
 * Author trust is not the point. An OWNER could type a script tag and own
 * their own shop; STAFF are a lower bar, and an imported CSV is somebody
 * else's HTML entirely -- a Woo export from a hacked WordPress carries
 * whatever was in that database.
 */

/** Tag -> the attributes it may keep. Everything else goes. */
const ALLOWED_TAGS: Record<string, readonly string[]> = {
  p: [],
  br: [],
  hr: [],
  h2: [],
  h3: [],
  h4: [],
  h5: [],
  h6: [],
  strong: [],
  b: [],
  em: [],
  i: [],
  u: [],
  s: [],
  del: [],
  ins: [],
  sub: [],
  sup: [],
  small: [],
  code: [],
  pre: [],
  blockquote: [],
  ul: [],
  ol: ["start"],
  li: [],
  dl: [],
  dt: [],
  dd: [],
  table: [],
  thead: [],
  tbody: [],
  tfoot: [],
  caption: [],
  tr: [],
  th: ["colspan", "rowspan", "scope"],
  td: ["colspan", "rowspan"],
  a: ["href", "title"],
  img: ["src", "alt", "width", "height"],
  figure: [],
  figcaption: [],
  span: [],
  div: [],
};

/** Elements with no closing tag, so the stack must not wait for one. */
const VOID_TAGS = new Set(["br", "hr", "img"]);

/**
 * Dropped along with everything inside them. `h1` is not here but is not
 * allowed either: the page's own <h1> is the product name, and a second one
 * imported from a description would be a worse document outline, so an
 * imported h1 degrades to text rather than vanishing.
 */
const VOID_CONTENT_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "iframe",
  "object",
  "embed",
  "template",
  "svg",
  "math",
  "form",
  "input",
  "button",
  "select",
  "textarea",
  "link",
  "meta",
  "base",
  "title",
  "head",
]);

/**
 * The dropped tags that are VOID elements, so no closing tag is ever coming.
 *
 * Swallowing content until one arrived would eat the rest of the input. That
 * is not theoretical: the `text/html` flavour every browser puts on the
 * clipboard begins with `<meta charset="utf-8">`, so a table copied off a web
 * page and pasted into a description sanitised down to nothing at all. These
 * four drop the tag and keep reading.
 */
const VOID_DROPPED_TAGS = new Set(["meta", "link", "base", "input"]);

/** Numeric bounds on the two sizing attributes, so a table cannot be 1e9 wide. */
const MAX_DIMENSION = 4000;

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  trade: "™",
  reg: "®",
  copy: "©",
  deg: "°",
  times: "×",
  middot: "·",
  bull: "•",
  check: "✓",
};

/** Entities in, real characters out. Decoded first so escaping is final. */
function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body: string) => {
    if (body.startsWith("#")) {
      const code = body[1] === "x" || body[1] === "X"
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole;
      // Lone surrogates are not characters; String.fromCodePoint would throw.
      if (code >= 0xd800 && code <= 0xdfff) return "";
      try {
        return String.fromCodePoint(code);
      } catch {
        return whole;
      }
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named ?? whole;
  });
}

/** The only escaping in this file, applied to every piece of text and every
 *  attribute value on the way out. */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * A URL this shop will point at, or null.
 *
 * Checked after entity decoding and with whitespace removed, because
 * `java\tscript:` and `java&#09;script:` are both the same attack. Only the
 * schemes a product description has an honest use for survive.
 */
function safeUrl(raw: string, kind: "href" | "src"): string | null {
  // Control characters and spaces are stripped before the scheme is read --
  // browsers ignore them, so a check that does not would be looking at a
  // different string than the one that gets fetched.
  const value = decodeEntities(raw).replace(/[\u0000- \u007f-\u009f]/g, "");
  if (value === "") return null;

  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(value);
  if (scheme) {
    const allowed = kind === "href"
      ? ["http", "https", "mailto", "tel"]
      : ["http", "https"];
    if (!allowed.includes(scheme[1].toLowerCase())) return null;
    return value;
  }

  // No scheme: a relative path, a query or an in-page anchor. A
  // protocol-relative "//host" is treated as absolute and allowed; anything
  // starting with a backslash is not a path browsers agree on.
  if (value.startsWith("\\")) return null;
  if (kind === "href" && (value.startsWith("#") || value.startsWith("?"))) return value;
  if (value.startsWith("/") || /^[a-zA-Z0-9._~-]/.test(value)) return value;
  return null;
}

type Attributes = Map<string, string>;

/** Pull name/value pairs out of the raw text between a tag name and its `>`. */
function parseAttributes(raw: string): Attributes {
  const found: Attributes = new Map();
  const pattern = /([a-zA-Z_:][a-zA-Z0-9_:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(raw)) !== null) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    if (!found.has(name)) found.set(name, value);
  }
  return found;
}

/** Rebuild the attribute string for one tag from what the allowlist permits. */
function rebuildAttributes(tag: string, raw: string): string {
  const permitted = ALLOWED_TAGS[tag];
  if (permitted.length === 0) return "";

  const parsed = parseAttributes(raw);
  const parts: string[] = [];

  for (const name of permitted) {
    const value = parsed.get(name);
    if (value === undefined) continue;

    if (name === "href" || name === "src") {
      const url = safeUrl(value, name === "href" ? "href" : "src");
      if (url === null) continue;
      parts.push(`${name}="${escapeHtml(url)}"`);
      continue;
    }

    if (name === "width" || name === "height" || name === "colspan" || name === "rowspan" || name === "start") {
      const number = Number.parseInt(decodeEntities(value).trim(), 10);
      if (!Number.isFinite(number) || number < 1 || number > MAX_DIMENSION) continue;
      parts.push(`${name}="${number}"`);
      continue;
    }

    if (name === "scope") {
      const scope = decodeEntities(value).trim().toLowerCase();
      if (scope !== "row" && scope !== "col" && scope !== "rowgroup" && scope !== "colgroup") continue;
      parts.push(`scope="${scope}"`);
      continue;
    }

    parts.push(`${name}="${escapeHtml(decodeEntities(value))}"`);
  }

  // A link that leaves this shop opens in a new tab and is told not to pass
  // the opener along -- the window.opener reverse-tabnabbing route.
  if (tag === "a") {
    const href = parts.find((part) => part.startsWith('href="'));
    if (href && /^href="https?:/i.test(href)) {
      parts.push('target="_blank"', 'rel="noopener nofollow ugc"');
    }
  }
  if (tag === "img") {
    // Imported descriptions point at the old shop's uploads, which may be
    // slow or gone. Lazy and async keep that off the critical path.
    parts.push('loading="lazy"', 'decoding="async"');
  }

  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

/**
 * Sanitise a fragment of HTML down to the allowlist.
 *
 * Returns HTML that is safe to put through `dangerouslySetInnerHTML`. An
 * empty string in, an empty string out.
 */
export function sanitizeRichText(input: string): string {
  if (input.trim() === "") return "";

  const out: string[] = [];
  const open: string[] = [];
  // When set, everything is being swallowed until this tag closes.
  let skipUntil: string | null = null;
  let depth = 0;

  const token = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<!\s*[^>]*>|<\?[\s\S]*?(?:\?>|$)|<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

  let cursor = 0;
  let match: RegExpExecArray | null;

  const emitText = (text: string): void => {
    if (skipUntil !== null || text === "") return;
    out.push(escapeHtml(decodeEntities(text)));
  };

  while ((match = token.exec(input)) !== null) {
    emitText(input.slice(cursor, match.index));
    cursor = match.index + match[0].length;

    // Comments, doctypes, CDATA and processing instructions: dropped whole.
    if (match[2] === undefined) continue;

    const closing = match[1] === "/";
    const tag = match[2].toLowerCase();

    if (skipUntil !== null) {
      if (closing && tag === skipUntil) skipUntil = null;
      continue;
    }

    if (VOID_CONTENT_TAGS.has(tag)) {
      // A self-closed <input/> or <link/> has no end tag to wait for, and
      // neither does a plain <meta> -- see VOID_DROPPED_TAGS.
      if (
        !closing &&
        !VOID_DROPPED_TAGS.has(tag) &&
        !/\/\s*$/.test(match[3])
      ) {
        skipUntil = tag;
      }
      continue;
    }

    if (!Object.hasOwn(ALLOWED_TAGS, tag)) continue; // Tag dropped, text kept.

    if (closing) {
      const at = open.lastIndexOf(tag);
      if (at === -1) continue; // Stray close tag.
      // Close anything left open inside it, so the output always nests.
      for (let index = open.length - 1; index >= at; index -= 1) {
        out.push(`</${open[index]}>`);
      }
      open.length = at;
      continue;
    }

    if (VOID_TAGS.has(tag)) {
      out.push(`<${tag}${rebuildAttributes(tag, match[3])}>`);
      continue;
    }

    // A ceiling on nesting: deeply nested markup is either a mistake or an
    // attempt to make the renderer do the work. Content is kept, tags are not.
    depth += 1;
    if (depth > 64) {
      depth -= 1;
      continue;
    }
    out.push(`<${tag}${rebuildAttributes(tag, match[3])}>`);
    open.push(tag);
  }

  emitText(input.slice(cursor));

  for (let index = open.length - 1; index >= 0; index -= 1) {
    out.push(`</${open[index]}>`);
  }

  return out.join("").trim();
}

/** Does this look like markup, or like something a person typed? */
export function looksLikeHtml(input: string): boolean {
  return /<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^>]*)?>/.test(input);
}

/**
 * Is there anything here worth showing?
 *
 * `<p></p>` and `<p>&nbsp;</p>` are what a WYSIWYG leaves behind in a field
 * somebody cleared, and a Woo export is full of them. Stored as-is they are
 * truthy, which is enough to put an empty Description tab on a product page.
 *
 * An image counts as content even with no words beside it, and so does a
 * horizontal rule -- so this asks about TEXT only after ruling those out.
 */
export function isRichTextEmpty(html: string | null | undefined): boolean {
  const value = (html ?? "").trim();
  if (value === "") return true;
  if (/<(?:img|hr)\b/i.test(value)) return false;
  return richTextToPlain(value) === "";
}

/**
 * What the storefront renders for a description, whichever era it came from.
 *
 * Plain text predates this file -- everything typed into the admin before
 * descriptions were HTML, and everything the importer used to flatten. It is
 * escaped and given paragraphs, so a blank line still means a blank line
 * instead of collapsing into one block. Markup goes through the sanitiser.
 */
export function descriptionToHtml(raw: string | null | undefined): string {
  const value = (raw ?? "").trim();
  if (value === "") return "";

  if (looksLikeHtml(value)) {
    const html = sanitizeRichText(value);
    // A row that predates isRichTextEmpty may still hold `<p></p>`; an empty
    // string here is what keeps the Description tab from appearing for it.
    return isRichTextEmpty(html) ? "" : html;
  }

  return value
    .split(/\n{2,}/)
    .map((block) => `<p>${escapeHtml(block.trim()).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/**
 * A readable one-line summary of a description, for a meta tag or a card.
 *
 * Takes the HTML apart rather than the original markup so it can never leak
 * a tag into a place that does not escape, and so a table reads as words
 * with spaces between them instead of running together.
 */
export function richTextToPlain(raw: string | null | undefined): string {
  const value = (raw ?? "").trim();
  if (value === "") return "";

  return decodeEntities(
    sanitizeRichText(value)
      .replace(/<(?:br|\/p|\/h[2-6]|\/li|\/tr|\/td|\/th|hr)\s*\/?>/gi, " ")
      .replace(/<[^>]*>/g, ""),
  )
    .replace(/\s+/g, " ")
    .trim();
}
