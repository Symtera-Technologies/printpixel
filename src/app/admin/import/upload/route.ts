import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/auth";
import { LOGIN_EXPIRED_PATH } from "@/lib/session";
import { ImportStorageError, saveImportFile } from "@/lib/import-storage";
import { createBatch } from "@/lib/import/batches";
import { ImportKindSchema } from "@/lib/validation";

/**
 * Takes the uploaded CSV and opens a batch for it.
 *
 * A route handler and NOT a Server Action, for one blunt reason: Server Action
 * request bodies are capped at 1MB by default, and a WooCommerce catalogue
 * export is routinely twenty times that. The cap for this route is the 25MB
 * saveImportFile enforces.
 *
 * It answers with a redirect either way, so the no-JavaScript path is an
 * ordinary form post that lands on a page.
 */
export async function POST(request: Request) {
  // Not requireAdmin(): a signed-out post should land on the login page rather
  // than throw at somebody who has been away from their desk.
  const admin = await getCurrentAdmin();
  if (!admin) redirect(LOGIN_EXPIRED_PATH);

  // Importing writes to every table that matters and fetches from addresses a
  // file chooses. That is an owner's decision, not a staff one.
  if (admin.role !== "OWNER") redirect("/admin/import?error=owner");

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    redirect("/admin/import?error=too-big");
  }

  const kind = ImportKindSchema.safeParse(form.get("kind"));
  if (!kind.success) redirect("/admin/import?error=kind");

  const file = form.get("file");
  if (!(file instanceof File)) redirect("/admin/import?error=file");

  let storagePath: string;
  try {
    ({ storagePath } = await saveImportFile(file));
  } catch (error) {
    if (error instanceof ImportStorageError) {
      redirect(`/admin/import?error=${encodeURIComponent(error.message)}`);
    }
    throw error;
  }

  const batchId = await createBatch({
    kind: kind.data,
    filename: file.name,
    storagePath,
    startedById: admin.id,
  });

  redirect(`/admin/import/${batchId}`);
}
