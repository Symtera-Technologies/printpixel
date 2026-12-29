"use client";

import {
  useActionState,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { useFormStatus } from "react-dom";
import {
  EmptyState,
  Field,
  FormMessage,
  dangerButtonClass,
  inputClass,
  labelClass,
  secondaryButtonClass,
} from "@/components/ui/form";
import { SubmitButton } from "@/components/ui/submit-button";
import { MockupView } from "@/components/store/mockup-view";
import { EMPTY_ACTION_STATE, type ActionState } from "@/lib/action-state";
import { MOCKUPS, MOCKUP_KEYS, getMockup } from "@/lib/mockups";
import {
  PRINT_AREA_LIMIT,
  PRINT_CANVAS,
  PRODUCT_QTY_MAX,
  defaultPrintAreas,
  type PrintAreaInput,
} from "@/lib/validation";

export type CustomisationValues = {
  minOrderQty: number;
  /** A key of MOCKUPS, or "" when the product takes no artwork. */
  mockup: string;
  areas: PrintAreaInput[];
};

/** A row as typed: the numbers stay strings so a half-typed one is not lost. */
type Row = Record<"id" | "side" | "name" | "x" | "y" | "w" | "h", string>;

const toRow = (area: PrintAreaInput): Row => ({
  id: area.id,
  side: area.side,
  name: area.name,
  x: String(area.x),
  y: String(area.y),
  w: String(area.w),
  h: String(area.h),
});

const RECT_FIELDS = [
  { field: "x", name: "areaX", label: "Left" },
  { field: "y", name: "areaY", label: "Top" },
  { field: "w", name: "areaW", label: "Width" },
  { field: "h", name: "areaH", label: "Height" },
] as const;

/** What to call each field when the server refuses a row. */
const ROW_FIELD_LABELS = {
  side: "Side",
  name: "Name",
  x: "Left",
  y: "Top",
  w: "Width",
  h: "Height",
} as const;

type RowField = keyof typeof ROW_FIELD_LABELS;

const cellInput = `${inputClass} px-2 py-1.5`;

/**
 * The minimum order, the mockup and the print areas of one product.
 *
 * One form, and every button on it is a submit: `op` tells the action which
 * was pressed, so adding, removing and reordering areas all work with
 * JavaScript off and all save the card. What scripting adds is the picture --
 * the outlines beside the list follow the numbers as they are typed.
 */
export function CustomisationForm({
  action,
  initial,
  maxPerOrder,
  lineLimit,
}: {
  action: (previous: ActionState, formData: FormData) => Promise<ActionState>;
  initial: CustomisationValues;
  /** The product's own ceiling; 0 for none. */
  maxPerOrder: number;
  /** The store-wide "units per line", which no product rule can exceed. */
  lineLimit: number;
}) {
  const [state, formAction] = useActionState(action, EMPTY_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {/* Enter in any box means "save". A form's default button is its first
          submit in document order, which without this one would be a row's
          Up. */}
      <button type="submit" tabIndex={-1} aria-hidden="true" className="sr-only">
        Save
      </button>

      <FormMessage ok={state.ok} message={state.message} />

      {/* Keyed on what is saved. A save that changed something remounts the
          fields on the server's rows, new ids included; a refused one changes
          nothing here, so what was typed is still in the boxes. */}
      <Fields
        key={JSON.stringify(initial)}
        initial={initial}
        errors={state.errors ?? {}}
        maxPerOrder={maxPerOrder}
        lineLimit={lineLimit}
      />
    </form>
  );
}

/**
 * A controlled <select> that keeps its value through the form reset React
 * runs after every action.
 *
 * React keeps a controlled input's `value` attribute in step with what was
 * typed, so a reset puts the same text back. It does not do that for a
 * select: no option carries `selected`, so the reset lands on the first one
 * -- "None", here -- while the state and the preview still say T-shirt, and
 * the next save posted "no mockup" and took every print area with it. Marking
 * the chosen option as the default one makes the reset put back what is shown.
 */
function Select({
  value,
  ...props
}: ComponentProps<"select"> & { value: string }) {
  const ref = useRef<HTMLSelectElement>(null);

  // Every render, not only when the value moves: the options change too.
  useLayoutEffect(() => {
    for (const option of ref.current?.options ?? []) {
      option.defaultSelected = option.value === value;
    }
  });

  return <select ref={ref} value={value} {...props} />;
}

/** A button that submits the card with an `op`. See saveCustomisationAction. */
function OpButton({
  op,
  label,
  disabled,
  confirm,
  danger,
  children,
}: {
  op: string;
  label?: string;
  disabled?: boolean;
  confirm?: string;
  danger?: boolean;
  children: ReactNode;
}) {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      name="op"
      value={op}
      aria-label={label}
      disabled={disabled || pending}
      // The server checks every row whichever button was pressed. The
      // browser's own check would stop a half-filled row being removed.
      formNoValidate
      className={`${danger ? dangerButtonClass : secondaryButtonClass} px-2`}
      onClick={
        confirm
          ? (event) => {
              if (!window.confirm(confirm)) event.preventDefault();
            }
          : undefined
      }
    >
      {children}
    </button>
  );
}

function Fields({
  initial,
  errors,
  maxPerOrder,
  lineLimit,
}: {
  initial: CustomisationValues;
  errors: Record<string, string>;
  maxPerOrder: number;
  lineLimit: number;
}) {
  const [minOrderQty, setMinOrderQty] = useState(String(initial.minOrderQty));
  const [mockupKey, setMockupKey] = useState(initial.mockup);
  const [rows, setRows] = useState(() => initial.areas.map(toRow));
  const mockup = getMockup(mockupKey);

  // A rectangle is a place on one mockup's drawing and means nothing on
  // another, so a different mockup starts from its own areas. Going back to
  // the saved one brings the saved rows back, ids and all.
  const pickMockup = (next: string) => {
    setMockupKey(next);
    setRows(
      (next === initial.mockup ? initial.areas : defaultPrintAreas(next)).map(
        toRow,
      ),
    );
  };

  const edit = (index: number, field: keyof Row, value: string) =>
    setRows(
      rows.map((row, at) => (at === index ? { ...row, [field]: value } : row)),
    );

  // Tagged with the row's number, not its name: placements on one side sit
  // inside each other, and three names at the same corner are unreadable.
  const guides = rows
    .map((row, index) => ({
      side: row.side,
      label: String(index + 1),
      x: Number(row.x),
      y: Number(row.y),
      w: Number(row.w),
      h: Number(row.h),
    }))
    .filter(
      (guide) =>
        [guide.x, guide.y, guide.w, guide.h].every(Number.isFinite) &&
        guide.w > 0 &&
        guide.h > 0,
    );

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Minimum order quantity"
          htmlFor="minOrderQty"
          error={errors.minOrderQty}
          hint={`The fewest units a shopper can order in one line. 1 means no minimum.${
            maxPerOrder > 0
              ? ` This product's maximum per order is ${maxPerOrder}.`
              : ""
          }`}
        >
          <input
            id="minOrderQty"
            name="minOrderQty"
            type="number"
            min={1}
            max={PRODUCT_QTY_MAX}
            step={1}
            required
            value={minOrderQty}
            onChange={(event) => setMinOrderQty(event.currentTarget.value)}
            className={inputClass}
          />
        </Field>

        <Field
          label="Mockup"
          htmlFor="mockup"
          error={errors.mockup}
          hint="What shoppers see their artwork on. None means this product takes no artwork. Changing it starts the print areas again from the new mockup's own."
        >
          <Select
            id="mockup"
            name="mockup"
            value={mockupKey}
            onChange={(event) => pickMockup(event.currentTarget.value)}
            className={inputClass}
          >
            <option value="">None</option>
            {MOCKUP_KEYS.map((key) => (
              <option key={key} value={key}>
                {MOCKUPS[key].label}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {Number(minOrderQty) > lineLimit ? (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200">
          {`The store-wide limit is ${lineLimit} units per line, so nobody can order this product until the minimum is ${lineLimit} or less, or an owner raises the limit under Settings, Order limits.`}
        </p>
      ) : null}

      {/* The mockup the rows below were drawn for. With scripting on it
          follows the picker, because picking swaps the rows. With it off the
          picker can move alone, and the action sees the two disagree. */}
      <input type="hidden" name="areasFor" value={mockupKey} />

      {mockup ? (
        <div className="grid items-start gap-6 border-t border-zinc-200 pt-4 lg:grid-cols-[minmax(0,1fr)_15rem] dark:border-zinc-800">
          <div className="flex flex-col gap-3">
            <div>
              <p className={labelClass}>Print areas</p>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                {`Where artwork can go. A shopper picks one area per side and their artwork is fitted inside it. Left, top, width and height are positions on a ${PRINT_CANVAS} by ${PRINT_CANVAS} canvas, measured from the top left corner, and each area is outlined in the drawing under its number. Every button below saves the whole card.`}
              </p>
            </div>

            {rows.length === 0 ? (
              <EmptyState>
                No print areas, so shoppers cannot add artwork to this product
                yet.
              </EmptyState>
            ) : (
              <ol className="flex flex-col gap-2">
                {rows.map((row, index) => {
                  const number = index + 1;
                  const rowError = (
                    Object.keys(ROW_FIELD_LABELS) as RowField[]
                  )
                    .map((field) => {
                      const message = errors[`areas.${index}.${field}`];
                      return message
                        ? `${ROW_FIELD_LABELS[field]}: ${message}`
                        : null;
                    })
                    .find(Boolean);

                  return (
                    <li
                      key={index}
                      className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800"
                    >
                      <input type="hidden" name="areaId" value={row.id} />
                      <div className="flex flex-wrap items-center gap-2">
                        {/* The number its outline carries in the drawing. */}
                        <span className="w-5 shrink-0 text-center text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                          {number}
                        </span>
                        {/* Sized by a wrapper: inputClass is full-width. */}
                        <div className="w-32 shrink-0">
                          <Select
                            name="areaSide"
                            value={row.side}
                            onChange={(event) =>
                              edit(index, "side", event.currentTarget.value)
                            }
                            aria-label={`Side of area ${number}`}
                            className={cellInput}
                          >
                            {mockup.sides.map((side) => (
                              <option key={side.key} value={side.key}>
                                {side.label}
                              </option>
                            ))}
                          </Select>
                        </div>
                        <input
                          name="areaName"
                          value={row.name}
                          onChange={(event) =>
                            edit(index, "name", event.currentTarget.value)
                          }
                          required
                          maxLength={64}
                          placeholder="Left chest"
                          aria-label={`Name of area ${number}`}
                          className={`${cellInput} min-w-36 flex-1`}
                        />
                        <div className="flex gap-1.5">
                          <OpButton
                            op={`up:${index}`}
                            label={`Move area ${number} up`}
                            disabled={index === 0}
                          >
                            Up
                          </OpButton>
                          <OpButton
                            op={`down:${index}`}
                            label={`Move area ${number} down`}
                            disabled={index === rows.length - 1}
                          >
                            Down
                          </OpButton>
                          <OpButton
                            op={`remove:${index}`}
                            label={`Remove area ${number}`}
                            danger
                            confirm={`Remove "${row.name}"? Baskets holding artwork placed there lose that print. Orders already placed keep theirs.`}
                          >
                            Remove
                          </OpButton>
                        </div>
                      </div>

                      <div className="mt-2 grid grid-cols-4 gap-2">
                        {RECT_FIELDS.map(({ field, name, label }) => (
                          <label
                            key={field}
                            className="flex flex-col gap-1 text-xs text-zinc-500 dark:text-zinc-400"
                          >
                            {label}
                            <input
                              name={name}
                              type="number"
                              min={0}
                              max={PRINT_CANVAS}
                              step={1}
                              required
                              value={row[field]}
                              onChange={(event) =>
                                edit(index, field, event.currentTarget.value)
                              }
                              className={cellInput}
                            />
                          </label>
                        ))}
                      </div>

                      {rowError ? (
                        <p className="mt-2 text-xs text-red-600 dark:text-red-400">
                          {rowError}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            )}

            <div className="flex flex-wrap gap-2">
              <OpButton op="add" disabled={rows.length >= PRINT_AREA_LIMIT}>
                Add an area
              </OpButton>
              <OpButton
                op="defaults"
                confirm={`Replace these print areas with the ${mockup.label} mockup's defaults? Baskets holding artwork on the current areas lose those prints.`}
              >
                Use the mockup&rsquo;s default areas
              </OpButton>
            </div>
          </div>

          {/* One drawing per side, each outlining the areas on it. */}
          <div className="grid grid-cols-2 gap-3 lg:sticky lg:top-4 lg:grid-cols-1">
            {mockup.sides.map((side) => (
              <figure key={side.key}>
                <MockupView
                  mockup={mockup.key}
                  side={side.key}
                  guides={guides}
                  title={`${mockup.label}, ${side.label}, with its print areas outlined`}
                  className="aspect-square w-full rounded-md border border-zinc-200 bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950"
                />
                <figcaption className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  {side.label}
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      ) : null}

      <div>
        <SubmitButton pendingLabel="Saving...">Save customisation</SubmitButton>
      </div>
    </>
  );
}
