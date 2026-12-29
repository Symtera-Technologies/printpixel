import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getDiscountedProducts } from "@/lib/catalog";
import { getSettings } from "@/lib/settings";
import {
  collectionPageJsonLd,
  getSeoSettings,
  socialCard,
} from "@/lib/seo";
import { PageHeader, leadClass } from "@/components/store/breadcrumbs";
import { JsonLd } from "@/components/store/json-ld";
import { ProductGrid } from "@/components/store/product-card";
import { ProductGridSkeleton } from "@/components/store/skeleton";

export async function generateMetadata(): Promise<Metadata> {
  "use cache";
  const [settings, seo] = await Promise.all([getSettings(), getSeoSettings()]);
  const title = `Offers — ${settings.name}`;
  const description = `Products currently reduced at ${settings.name}. Each one shows the price it was reduced from.`;

  return {
    title,
    description,
    alternates: { canonical: "/sale" },
    ...socialCard({ settings, seo, path: "/sale", title, description }),
  };
}

/**
 * The offers page. "On offer" means a variant whose compare-at price is above
 * its selling price, which is the only definition the data supports -- there
 * is no separate "sale" flag to get out of step with the prices actually
 * charged.
 */
export default function SalePage() {
  return (
    <div className="space-y-10">
      <PageHeader
        trail={[
          { name: "Home", path: "/" },
          { name: "Offers", path: "/sale" },
        ]}
        title="Offers"
      >
        <p className={leadClass}>
          Products with a reduced price. Each one shows the price it was
          reduced from.
        </p>
      </PageHeader>

      <Suspense fallback={<ProductGridSkeleton count={8} />}>
        <Offers />
      </Suspense>
    </div>
  );
}

async function Offers() {
  const [settings, offers] = await Promise.all([
    getSettings(),
    getDiscountedProducts(48),
  ]);

  if (offers.length === 0) {
    return (
      <p className="max-w-[36rem] border border-border-subtle p-6 text-ink-soft">
        Nothing is reduced at the moment.{" "}
        <Link href="/products" className="text-ink underline underline-offset-4">
          See all products
        </Link>
        .
      </p>
    );
  }

  return (
    <div className="space-y-6">
      <JsonLd
        data={collectionPageJsonLd({
          path: "/sale",
          name: `Offers at ${settings.name}`,
          description: "Products with a reduced price.",
          products: offers,
          settings,
          total: offers.length,
        })}
      />

      <p className="text-ink-soft">
        <span className="font-bold tabular-nums text-ink">{offers.length}</span>{" "}
        {offers.length === 1 ? "product" : "products"} on offer, newest first
      </p>
      <ProductGrid
        products={offers}
        currency={settings.currency}
        locale={settings.locale}
      />
    </div>
  );
}
