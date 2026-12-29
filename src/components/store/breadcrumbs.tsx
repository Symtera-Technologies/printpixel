import type { ReactNode } from "react";
import Link from "next/link";
import { breadcrumbJsonLd, type Crumb } from "@/lib/seo";
import { JsonLd } from "./json-ld";

/**
 * The trail, drawn once and described once.
 *
 * A breadcrumb is two things at the same time: a way back for a visitor who
 * landed three levels deep from a search result, and the only statement on
 * the page about where the page sits in the shop. Rendering the markup from
 * the same array as the links is what keeps the two from disagreeing -- the
 * failure mode of hand-written BreadcrumbList is a trail that describes a
 * structure the site stopped having.
 *
 * The last crumb is the current page: it gets no link, and schema.org wants
 * it listed all the same.
 */
export function Breadcrumbs({ trail }: { trail: Crumb[] }) {
  if (trail.length === 0) return null;

  return (
    <>
      <JsonLd data={breadcrumbJsonLd(trail)} />
      <nav aria-label="Breadcrumb" className="text-[.9375rem] text-ink-soft">
        <ol className="flex flex-wrap items-center gap-x-2">
          {trail.map((crumb, index) => {
            const isLast = index === trail.length - 1;
            return (
              <li key={crumb.path} className="flex items-center gap-x-2">
                {isLast ? (
                  <span className="text-ink" aria-current="page">
                    {crumb.name}
                  </span>
                ) : (
                  <Link
                    href={crumb.path}
                    // Padded to a 44px target without moving the baseline.
                    className="-my-3 py-3 underline-offset-4 hover:text-ink hover:underline"
                  >
                    {crumb.name}
                  </Link>
                )}
                {isLast ? null : (
                  <span aria-hidden="true" className="text-ink-faint">
                    /
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
    </>
  );
}

/**
 * How every catalogue and information page opens: the trail, the title, and
 * whatever the page says about itself.
 *
 * The title is set as three ink plates behind paper-white type (`.reg`, from
 * the brand stylesheet). `starting:` pulls the plates apart for the first
 * frame, so the heading arrives out of register and snaps true: the one moment
 * of motion a listing page has, and it needs no script.
 */
export function PageHeader({
  trail,
  title,
  children,
}: {
  trail: Crumb[];
  title: string;
  children?: ReactNode;
}) {
  return (
    <header className="space-y-4">
      <Breadcrumbs trail={trail} />
      <h1 className="reg font-display text-[clamp(2.6rem,5.2vw,4.75rem)] leading-[.94] font-extrabold tracking-[-.012em] text-balance text-ink transition-[text-shadow] duration-700 [font-stretch:75%] motion-reduce:transition-none starting:[--sep:.07em]">
        {title}
      </h1>
      {children}
    </header>
  );
}

/** The sentence under a title. `speakable` marks it for voice assistants. */
export const leadClass = "speakable max-w-[36rem] text-[1.0625rem] text-ink-soft";
