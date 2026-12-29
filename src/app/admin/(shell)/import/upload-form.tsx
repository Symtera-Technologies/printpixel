"use client";

import { useState } from "react";
import { Field, inputClass, labelClass, buttonClass } from "@/components/ui/form";

/**
 * Posts straight to the route handler at /admin/import/upload rather than to a
 * Server Action, because Server Action bodies are capped at 1MB and these
 * files are not. A plain multipart form, so it works with JavaScript off.
 */
export function UploadForm() {
  const [kind, setKind] = useState<"products" | "orders">("products");

  return (
    <form
      action="/admin/import/upload"
      method="post"
      encType="multipart/form-data"
      className="flex flex-col gap-4"
    >
      <Field label="What is in this file?" htmlFor="kind">
        <select
          id="kind"
          name="kind"
          value={kind}
          onChange={(event) => setKind(event.target.value as "products" | "orders")}
          className={inputClass}
        >
          <option value="products">Products</option>
          <option value="orders">Orders</option>
        </select>
      </Field>

      <Field
        label="The CSV"
        htmlFor="file"
        hint="Up to 25MB. Nothing is imported until you have seen a preview."
      >
        <input
          id="file"
          name="file"
          type="file"
          accept=".csv,text/csv"
          required
          className={inputClass}
        />
      </Field>

      <div className="rounded-md bg-zinc-50 p-3 text-xs text-zinc-600 dark:bg-zinc-800/50 dark:text-zinc-400">
        {kind === "products" ? (
          <p>
            In WordPress, go to <strong>Products &rarr; All Products</strong> and
            press <strong>Export</strong>. Leave every column selected and
            export. The file it gives you is the file to upload here &mdash;
            there is nothing to edit.
          </p>
        ) : (
          <p>
            WooCommerce has no built-in order export, so this needs an export
            plugin. Any CSV will do: you will be asked once which of its columns
            mean what, and that answer is remembered. Import your products
            first, so order lines can be matched to them.
          </p>
        )}
      </div>

      <button type="submit" className={buttonClass}>
        Upload and read it
      </button>

      <p className={labelClass}>
        The old site should still be online if you want the product photographs
        to come across: they are fetched from it by URL.
      </p>
    </form>
  );
}
