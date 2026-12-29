import { jsonLdScript } from "@/lib/json-ld";

/**
 * One schema.org node, as a script tag.
 *
 * Separate scripts rather than one @graph array: a page's nodes are built by
 * whichever component knows the facts, a malformed one only costs its own
 * script, and the whole document stays readable in view-source. Consumers
 * join them up by @id, which is what the ids in lib/seo.ts are for.
 */
export function JsonLd({ data }: { data: unknown }) {
  return (
    <script
      type="application/ld+json"
      // Rendered server-side from escaped JSON; see lib/json-ld.ts.
      dangerouslySetInnerHTML={{ __html: jsonLdScript(data) }}
    />
  );
}
