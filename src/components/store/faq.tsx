import { faqJsonLd, type Faq } from "@/lib/seo";
import { JsonLd } from "./json-ld";

/**
 * The shop's standing answers, on the page and in the markup.
 *
 * Built from <details>, so every answer opens without JavaScript and all of
 * them are in the HTML whether or not anyone clicks: a crawler, a screen
 * reader and a visitor with scripting off all get the same text. Answers
 * hidden behind a click are still indexed, but only because they are present
 * in the document -- which is exactly why this is not a JS accordion.
 *
 * `speakable` on the surrounding section marks these as the part of the page
 * worth reading aloud, which is the only machine-readable hint a voice
 * assistant gets about which sentence answers the question it was asked.
 */
export function FaqSection({
  faqs,
  heading = "Questions people ask",
  intro,
}: {
  faqs: Faq[];
  heading?: string;
  intro?: string;
}) {
  if (faqs.length === 0) return null;

  return (
    <section aria-labelledby="faq-heading" className="space-y-6">
      <JsonLd data={faqJsonLd(faqs)} />

      <div className="space-y-3">
        <h2 id="faq-heading" className="reg text-3xl sm:text-5xl">
          {heading}
        </h2>
        {intro ? <p className="max-w-2xl text-ink-soft">{intro}</p> : null}
      </div>

      <ul className="divide-y divide-border-subtle border-y border-border-subtle">
        {faqs.map((faq) => (
          <li key={faq.q}>
            <details className="group">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 text-lg font-semibold text-ink marker:content-none">
                <span>{faq.q}</span>
                {/* A plus that turns into a cross: two hairlines, no glyph. */}
                <span
                  aria-hidden="true"
                  className="relative size-4 shrink-0 transition-transform before:absolute before:inset-x-0 before:top-1/2 before:h-0.5 before:-translate-y-1/2 before:bg-current after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-current group-open:rotate-45 motion-reduce:transition-none"
                />
              </summary>
              {/* The answer sentence an assistant would quote: kept short,
                  complete on its own, and never a cross-reference. */}
              <p className="speakable max-w-3xl pb-5 leading-relaxed text-ink-soft">
                {faq.a}
              </p>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
