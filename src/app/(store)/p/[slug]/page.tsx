import { Suspense } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getCmsPage } from "@/lib/catalog";
import { getSettings } from "@/lib/settings";
import { descriptionToHtml } from "@/lib/rich-text";
import { PageHeader } from "@/components/store/breadcrumbs";
import { QuoteForm } from "@/components/store/quote-form";
import { QUOTE_HREF } from "@/components/store/shell/nav";

type Props = PageProps<"/p/[slug]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const page = await getCmsPage(slug);
  if (!page) return { title: "Page not found" };

  const settings = await getSettings();
  return {
    title: page.seoTitle ?? `${page.title} — ${settings.name}`,
    description: page.seoDesc ?? undefined,
    alternates: { canonical: `/p/${page.slug}` },
  };
}

/**
 * The database reads sit inside <Suspense>, which is a deliberate trade-off.
 *
 * Reading above the boundary would make a draft or missing slug a real HTTP
 * 404, but on a prerendered route it also freezes the page into build-time
 * HTML that tag invalidation never reaches -- an admin edit then never shows
 * up at all (measured: still stale after 80s and ~30 requests). Stale copy is
 * a real problem; the status code on a nonexistent URL is cosmetic by
 * comparison, and Next already injects `<meta name="robots" content="noindex">`
 * so it stays out of search results.
 *
 * Forcing a blocking render does not recover the status either: the
 * prerendered *layout* shell is flushed before the page component runs, so the
 * 200 is already committed. Only making the whole (store) subtree blocking
 * would change it -- too high a price for a status code. In `next dev`, where
 * nothing is prerendered, these URLs do answer 404.
 *
 * If hard statuses are ever required, the documented route is a slug check in
 * proxy.ts, which runs before the response starts.
 */
export default function CmsPage({ params }: Props) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <PageBody params={params} />
    </Suspense>
  );
}

function PageSkeleton() {
  return (
    <div className="max-w-[44rem] space-y-8">
      <div className="h-32 bg-surface motion-safe:animate-pulse" />
      <div className="h-64 bg-surface motion-safe:animate-pulse" />
    </div>
  );
}

async function PageBody({ params }: { params: Props["params"] }) {
  const { slug } = await params;
  const page = await getCmsPage(slug);
  if (!page) notFound();

  const settings = await getSettings();
  const updated = new Intl.DateTimeFormat(settings.locale, {
    dateStyle: "long",
  }).format(new Date(page.updatedAt));

  return (
    // 44rem at this size is about 75 characters a line. Left-aligned under
    // the title rather than centred: every other page hangs from that edge.
    <article className="max-w-[44rem] space-y-8">
      <PageHeader
        trail={[
          { name: "Home", path: "/" },
          { name: page.title, path: `/p/${page.slug}` },
        ]}
        title={page.title}
      />

      {/*
        The same pipeline as a product description (lib/rich-text.ts): markup
        is rebuilt from an allowlist, and a page typed as plain text is escaped
        and given a paragraph per blank line. Either way nothing an admin
        typed reaches the page unsanitised.
      */}
      <div
        className="store-prose text-[1.0625rem]"
        dangerouslySetInnerHTML={{ __html: descriptionToHtml(page.body) }}
      />

      {/* The one page with something to fill in: every "Request a quote"
          link on the site lands here. */}
      {`/p/${page.slug}` === QUOTE_HREF ? <QuoteForm /> : null}

      <p className="border-t border-border-subtle pt-4 text-[.9375rem] text-ink-soft">
        Last updated {updated}
      </p>
    </article>
  );
}
