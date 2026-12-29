import type { Metadata } from "next";
import Link from "next/link";
import { getSettings } from "@/lib/settings";
import { getTheme } from "@/lib/theme";
import { themeCss } from "@/lib/theme-css";
import { Lockup } from "@/components/store/shell/logo";
import { vars } from "@/components/store/shell/nav";
import "./brand.css";

export const metadata: Metadata = { title: "Page not found" };

/**
 * The 404, for every route: a heading printed out of register.
 *
 * It renders in place of the root layout's children, so outside the
 * storefront shell. That is why it brings its own `.pp` scope, the shop's
 * palette and a logo that leads home, rather than relying on a header.
 */
export default async function NotFound() {
  const [settings, theme] = await Promise.all([getSettings(), getTheme()]);

  return (
    <div className="pp flex flex-1 flex-col bg-background text-ink">
      <style>{themeCss(theme)}</style>
      <header className="site-header">
        <div className="wrap">
          <Link className="logo" href="/" aria-label={`${settings.name} home`}>
            <Lockup
              name={settings.name}
              logoPath={settings.logoPath}
              logoWidth={settings.logoWidth}
            />
          </Link>
        </div>
      </header>
      <main className="wrap grid flex-1 content-center justify-items-start gap-6 py-24">
        {/* `animate-none` holds the plates apart: this sheet never registers. */}
        <h1
          className="reg animate-none text-[clamp(3.25rem,11vw,9rem)]"
          style={vars({ "--sep": "0.06em" })}
        >
          Page not found
        </h1>
        <p className="max-w-md text-lg text-ink-soft">
          That page, product or category does not exist. It may have been
          moved or unpublished.
        </p>
        <div className="actions">
          <Link className="btn" href="/products">
            Browse products
          </Link>
          <Link className="btn btn--ghost" href="/">
            Go to the home page
          </Link>
        </div>
      </main>
    </div>
  );
}
