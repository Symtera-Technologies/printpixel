/**
 * JSON-LD goes into the page inside a <script> tag, so it is injected as raw
 * HTML. Product names and descriptions are admin-entered text, which means a
 * `</script>` in a product name would otherwise break out of the tag. Escaping
 * `<` is what makes that impossible; the rest of JSON is already inert.
 */
export function jsonLdScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
