import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/auth";
import { LOGIN_EXPIRED_PATH } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { batchReportCsv } from "@/lib/import/batches";

/**
 * Every row of an import and what became of it.
 *
 * The place an owner goes to find out what the "12 rows with problems" on the
 * screen actually were. A route handler because the answer is a file, and a
 * GET so it works with JavaScript off like the order export beside it.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const admin = await getCurrentAdmin();
  if (!admin) redirect(LOGIN_EXPIRED_PATH);
  if (admin.role !== "OWNER") redirect("/admin/import?error=owner");

  const { id } = await params;
  const batch = await prisma.importBatch.findUnique({
    where: { id },
    select: { id: true, kind: true, createdAt: true },
  });
  if (!batch) redirect("/admin/import");

  const csv = await batchReportCsv(batch.id);

  // Built from an enum, a cuid and a date, so there is nothing in it that
  // could break out of the header.
  const stamp = batch.createdAt.toISOString().slice(0, 10);
  const filename = `import-${batch.kind}-${stamp}-${batch.id.slice(-6)}.csv`;

  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      // Order reports carry customer-facing references: never cached anywhere.
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
