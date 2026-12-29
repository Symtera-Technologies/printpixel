import Link from "next/link";
import { Card } from "./form";

/**
 * What a staff admin sees where an owner would see a form.
 *
 * A screen explains itself rather than throwing or bouncing: staff reaching
 * /admin/settings from the nav have done nothing wrong, and a 500 or a silent
 * redirect to the dashboard reads as a broken shop. The actions behind these
 * screens still refuse outright -- that is where the boundary is.
 */
export function OwnerOnly({ what }: { what: string }) {
  return (
    <Card title="Owners only">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        {what} is limited to owner accounts. Everything else in the admin is
        yours to use -- ask an owner if you need this.
      </p>
      <p className="mt-3">
        <Link
          href="/admin"
          className="text-sm text-zinc-500 hover:underline dark:text-zinc-400"
        >
          Back to the dashboard
        </Link>
      </p>
    </Card>
  );
}
