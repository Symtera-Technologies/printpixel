"use client";

import { useId, useRef, useState } from "react";
import { Field, inputClass } from "@/components/ui/form";
import { descriptionToHtml } from "@/lib/rich-text";

/**
 * A description editor you paste into, with the HTML underneath if you want it.
 *
 * It used to be a textarea of raw markup, which meant that a benefits table --
 * the one thing a product description really needs structure for -- could only
 * be written by hand-authoring `<table>`. The way people actually make one is
 * to ask an AI for the table, copy it off the page, and paste it; WordPress has
 * always taken that paste and shown a table.
 *
 * So the editable area is `contentEditable`, and the paste handler takes the
 * **`text/html`** flavour the clipboard is already carrying. A textarea
 * silently uses the `text/plain` flavour instead, which is why pasting a table
 * into the old field gave a wall of tab-separated words: the markup was in the
 * clipboard the whole time, and nothing was reading it.
 *
 * Pasted markup goes straight through `descriptionToHtml` -- the SAME function
 * the storefront renders with -- so what lands in the editor is what the shop
 * will show, and anything the allowlist refuses is gone before it is ever on
 * screen. It is sanitised again on the server; this is a convenience, never
 * the check.
 *
 * The HTML view stays, because an imported Woo description sometimes needs
 * surgery and because a shop owner who knows what a `<table>` is should not
 * have that taken away.
 */

/** Matches ProductInput in lib/validation: the server refuses more. */
const MAX_LENGTH = 20_000;

export function RichTextField({
  label,
  name,
  rows,
  defaultValue,
  error,
  hint,
}: {
  label: string;
  name: string;
  rows: number;
  defaultValue: string;
  error?: string;
  hint?: string;
}) {
  const id = useId();
  const editor = useRef<HTMLDivElement | null>(null);

  /**
   * Set once and never again.
   *
   * React re-applies dangerouslySetInnerHTML only when the string changes, so
   * holding it still is what keeps the browser's own caret and undo history
   * intact while somebody types. Assigning innerHTML on a keystroke would put
   * the caret back at the start of the field on every character.
   */
  const [initialHtml] = useState(() => descriptionToHtml(defaultValue));

  /**
   * What gets posted -- and it starts as the stored string, NOT as the
   * rendered HTML above. Opening a product and saving it without touching the
   * description must not quietly rewrite a plain-text one into markup. Editing
   * it does, which is the point.
   */
  const [value, setValue] = useState(defaultValue);
  const [mode, setMode] = useState<"rich" | "html">("rich");

  const tooLong = value.length > MAX_LENGTH;

  const readEditor = (): void => {
    setValue(editor.current?.innerHTML ?? "");
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLDivElement>): void => {
    const html = event.clipboardData.getData("text/html");
    const text = event.clipboardData.getData("text/plain");
    if (html === "" && text === "") return;

    event.preventDefault();

    // descriptionToHtml sanitises markup and gives plain text its paragraphs,
    // so one call covers a table copied off a web page and a block of typing
    // copied out of an email.
    const clean = descriptionToHtml(html !== "" ? html : text);
    if (clean === "") return;

    // execCommand is deprecated and is still the only call that inserts at the
    // caret and leaves the browser's undo stack working. The Range API
    // alternative is thirty lines and loses ctrl-Z.
    document.execCommand("insertHTML", false, clean);
    readEditor();
  };

  const showRich = (): void => {
    // Both views stay mounted, so the editor exists to be filled right here --
    // no effect, and no frame where it is empty.
    if (editor.current) editor.current.innerHTML = descriptionToHtml(value);
    setMode("rich");
  };

  return (
    <Field label={label} htmlFor={id} error={error} hint={hint}>
      <div className="space-y-2">
        <div
          ref={editor}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label={label}
          onInput={readEditor}
          onBlur={readEditor}
          onPaste={handlePaste}
          dangerouslySetInnerHTML={{ __html: initialHtml }}
          style={{ minHeight: `${Math.max(rows, 4) * 1.6}rem` }}
          className={`${inputClass} store-prose overflow-y-auto text-sm ${
            mode === "rich" ? "" : "hidden"
          }`}
        />

        <textarea
          id={id}
          rows={rows}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          spellCheck={false}
          className={`${inputClass} font-mono text-xs ${mode === "html" ? "" : "hidden"}`}
        />

        {/* The contentEditable div is not a form control, so the value travels
            in here. The textarea deliberately has no name: two fields of the
            same name would post twice. */}
        <input type="hidden" name={name} value={value} />

        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500">
            {mode === "rich" ? (
              <>
                Type here, or paste a table straight from anywhere &mdash; it
                arrives as a table. Headings, bold, lists, links and tables are
                kept; scripts, styles and colours are removed.
              </>
            ) : (
              <>
                HTML is allowed: headings, <code>&lt;strong&gt;</code>, lists,
                links and <code>&lt;table&gt;</code>. Scripts, styles and event
                handlers are removed when you save.
              </>
            )}
          </p>
          <button
            type="button"
            onClick={mode === "rich" ? () => setMode("html") : showRich}
            className="shrink-0 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {mode === "rich" ? "Edit HTML" : "Back to text"}
          </button>
        </div>

        {tooLong ? (
          <p className="text-xs text-red-600 dark:text-red-400">
            This is {value.length.toLocaleString()} characters long, and{" "}
            {MAX_LENGTH.toLocaleString()} is the limit &mdash; saving will be
            refused until some of it comes out.
          </p>
        ) : null}
      </div>
    </Field>
  );
}
