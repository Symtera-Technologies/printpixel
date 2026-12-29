import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Suspense } from "react";
import Link from "next/link";
import { getCurrentAdmin } from "@/lib/auth";
import { logoutAction } from "../actions";
import { AdminBrand } from "../brand";
import { AdminSearchBox } from "./search-box";
import { NavItems } from "./nav-items";
import { AdminNavList } from "./nav-list";
import "../admin.css";

export const metadata: Metadata = {
  title: { default: "Admin", template: "%s - Admin" },
  robots: { index: false, follow: false },
};

// The browser's own chrome goes black with the page, as on the storefront.
export const viewport: Viewport = { themeColor: "#000000" };

/**
 * The back office's shell: a header across the top, the menu down the side.
 * Everything it looks like is in ../admin.css, under `.adm`.
 *
 * Not async, and it never awaits the session at the top level. With Cache
 * Components, an awaited session here would hold {children} behind the request
 * and cost the whole segment its static shell. The identity block gets its own
 * Suspense boundary instead.
 */
export default function AdminShellLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <div className="adm flex min-h-full flex-1 flex-col">
      <header className="adm-top">
        <Link href="/admin" className="adm-brand">
          <AdminBrand />
          <small>Back office</small>
        </Link>

        {/* In the header rather than in the main area: it is the same box on
            every screen, and the thing it replaces is guessing which of
            fourteen screens a surname is on. */}
        <AdminSearchBox />

        <div className="adm-id">
          <Suspense fallback={null}>
            <Identity />
          </Suspense>
        </div>
      </header>

      <div className="adm-body">
        {/* A strip of links on a phone, a rail from md up. */}
        <nav aria-label="Back office" className="adm-nav">
          {/* The links themselves are static; only which one is highlighted
              depends on the URL, so that part streams in behind the fallback. */}
          <Suspense fallback={<AdminNavList pathname={null} />}>
            <NavItems />
          </Suspense>
        </nav>

        <main className="adm-main">{children}</main>
      </div>
    </div>
  );
}

async function Identity() {
  const admin = await getCurrentAdmin();
  if (!admin) return null;

  return (
    <>
      <div className="adm-who">
        <p>{admin.name}</p>
        <p>{admin.email}</p>
      </div>
      <form action={logoutAction}>
        <button type="submit" className="adm-out">
          Sign out
        </button>
      </form>
    </>
  );
}
