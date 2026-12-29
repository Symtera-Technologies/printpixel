import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { EXPIRED_PARAM } from "@/lib/session";
import { AdminBrand } from "../brand";
import { LoginForm } from "./login-form";
import "../admin.css";

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#000000" };

/**
 * The shell is still static -- the form reads nothing per-request. Only the
 * notice depends on the URL, so it sits behind its own Suspense boundary and
 * streams in; reading searchParams at the top level would cost the whole page
 * its prerender.
 *
 * Redirecting an already-signed-in admin away from here is handled
 * optimistically in proxy.ts.
 */
export default function AdminLoginPage({
  searchParams,
}: PageProps<"/admin/login">) {
  return (
    <div className="adm adm-login">
      <div className="adm-login-brand">
        <div className="adm-brand">
          <AdminBrand />
        </div>
        <h1>Back office</h1>
        <p>Sign in to run the orders, the catalogue and the shop window.</p>
      </div>

      <div className="adm-login-panel">
        <Suspense fallback={null}>
          <ExpiredNotice searchParams={searchParams} />
        </Suspense>
        <LoginForm />
      </div>
    </div>
  );
}

/**
 * Why they are looking at this form again. The token they were holding was
 * refused, so signing in is all that is left to do -- and saying so beats a
 * login page that appears for no reason.
 *
 * It does not claim the cookie was cleared. proxy.ts deliberately writes
 * nothing on the strength of a marker that rides on the URL; the dead cookie
 * stays put until signing in overwrites it.
 */
async function ExpiredNotice({
  searchParams,
}: {
  searchParams: PageProps<"/admin/login">["searchParams"];
}) {
  const params = await searchParams;
  if (!(EXPIRED_PARAM in params)) return null;

  return (
    <p className="adm-login-note">
      That session is no longer valid. Sign in again to carry on.
    </p>
  );
}
