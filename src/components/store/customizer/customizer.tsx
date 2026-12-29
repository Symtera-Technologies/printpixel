"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { addToCartAction } from "@/app/(store)/cart/actions";
import { BulkPrices } from "@/components/store/bulk-prices";
import { MockupView } from "@/components/store/mockup-view";
import { EMPTY_ACTION_STATE } from "@/lib/action-state";
import {
  ARTWORK_ACCEPT,
  ARTWORK_MAX_BYTES,
  JOB_NOTES_MAX,
} from "@/lib/artwork-rules";
import type { ProductDetail, VariantDetail } from "@/lib/catalog";
import { colorFromLabel, getMockup } from "@/lib/mockups";
import { formatMoney } from "@/lib/money";
import { breakFor, priceAfter } from "@/lib/price-breaks";
import { SHARP_EDGE_PX, artworkProblem, variantFor } from "./logic";
import { Quantity } from "./quantity";
import { Viewer } from "./viewer";

/**
 * The customiser: a product, the shopper's artwork on it, and the form that
 * turns the two into a cart line.
 *
 * It is one <form> posting to addToCartAction with the fields that action
 * documents -- variantId, qty, notes, and art.<side> / area.<side> per side.
 * Everything live (the 3D viewer, the price, the job summary) is state laid
 * over that form. With scripting off it is still the form: file inputs,
 * radios, a quantity, a submit, and a <select> of variants in place of the
 * option buttons, which need script to resolve to one.
 *
 * Options are radios here, not the `?v=` links plain products use: a
 * navigation would throw away the files the shopper has chosen.
 *
 * Nothing is uploaded until the form is submitted. The preview is an object
 * URL of the file still sitting in its input.
 */

export type CustomizerProduct = {
  name: string;
  mockup: string;
  minOrderQty: number;
  priceBreaks: ProductDetail["priceBreaks"];
  trackInventory: boolean;
  options: ProductDetail["options"];
  /** `max` is the most one cart line may hold, from lib/limits.ts on the server. */
  variants: (Pick<
    VariantDetail,
    "id" | "sku" | "label" | "priceMinor" | "compareAtMinor" | "stock" | "selection"
  > & { max: number })[];
  printAreas: ProductDetail["printAreas"];
};

type Area = ProductDetail["printAreas"][number];
type Art = { url: string; name: string; width?: number; height?: number };

/**
 * With scripting off: hide what only script can drive, and put the real file
 * input back on show (it is otherwise tucked inside its "Upload" button).
 */
const NO_SCRIPT_CSS =
  ".js-only{display:none!important}" +
  ".nojs-file{position:static!important;width:auto!important;height:auto!important;margin:0!important;overflow:visible!important;clip:auto!important;clip-path:none!important;white-space:normal!important}";

const RADIO = "peer absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed";
const FOCUS =
  "peer-focus-visible:outline-3 peer-focus-visible:outline-offset-3 peer-focus-visible:outline-yellow";
const CHIP = `flex min-h-11 min-w-11 items-center justify-center gap-2 px-3.5 font-medium text-ink inset-ring-2 inset-ring-border-subtle peer-hover:inset-ring-ink peer-checked:bg-paper peer-checked:text-black peer-checked:inset-ring-paper peer-disabled:text-ink-faint peer-disabled:line-through peer-disabled:inset-ring-1 peer-disabled:inset-ring-border-subtle ${FOCUS}`;
const LABEL = "text-base font-bold text-ink";

/** A line of help or complaint under a field, flagged with a chip of ink. */
function Flag({ ink, children }: { ink: "bg-magenta" | "bg-yellow"; children: ReactNode }) {
  return (
    <p className="flex gap-2.5 text-[.9375rem] text-ink">
      <span aria-hidden="true" className={`mt-1.5 size-2.5 shrink-0 ${ink}`} />
      <span>{children}</span>
    </p>
  );
}

export function Customizer({
  product,
  initialVariantId,
  currency,
  locale,
  header,
  smallPrint,
}: {
  product: CustomizerProduct;
  initialVariantId: string;
  currency: string;
  locale: string;
  /** Name, description and rating, rendered on the server. */
  header: ReactNode;
  /** The shop's payment note, under the button. */
  smallPrint?: string;
}) {
  const def = getMockup(product.mockup);
  // Sides in the mockup's order, each with this product's own areas. A side
  // the product does not print on is still drawn, it just takes no artwork.
  const fields = (def?.sides ?? [])
    .map((side) => ({
      key: side.key,
      label: side.label,
      areas: product.printAreas.filter((area) => area.side === side.key),
    }))
    .filter((field) => field.areas.length > 0);

  const optionIds = product.options.map((option) => option.id);
  const [selection, setSelection] = useState(
    () =>
      (product.variants.find((v) => v.id === initialVariantId) ?? product.variants[0]).selection,
  );
  const variant =
    product.variants.find((v) => optionIds.every((id) => v.selection[id] === selection[id])) ??
    product.variants[0];

  const [side, setSide] = useState(fields[0]?.key ?? "front");
  const [areaIds, setAreaIds] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((field) => [field.key, field.areas[0].id])),
  );
  const [art, setArt] = useState<Record<string, Art | undefined>>({});
  const [artErrors, setArtErrors] = useState<Record<string, string | undefined>>({});
  const [qty, setQty] = useState(product.minOrderQty);
  const [notice, setNotice] = useState<string | null>(null);
  const [state, formAction, pending] = useActionState(addToCartAction, EMPTY_ACTION_STATE);

  // Object URLs outlive the component unless they are handed back.
  const urls = useRef(art);
  useEffect(() => {
    urls.current = art;
  });
  useEffect(
    () => () => {
      for (const held of Object.values(urls.current)) {
        if (held) URL.revokeObjectURL(held.url);
      }
    },
    [],
  );

  const money = (minor: number) => formatMoney(minor, currency, locale);
  const min = product.minOrderQty;
  const soldOut = product.trackInventory && variant.stock <= 0;
  // The ceiling can sit under the minimum run: too little stock, or a
  // per-order limit set lower than the minimum. Either way it cannot be bought.
  const short = !soldOut && variant.max < min;
  const held = Math.max(min, Math.min(qty, variant.max));
  // What the cart will charge for this many, before anything else of the
  // product already in it is counted in (which can only make it cheaper).
  const unit = priceAfter(variant.priceMinor, breakFor(held, product.priceBreaks));
  const onSale = variant.compareAtMinor !== null && variant.compareAtMinor > variant.priceMinor;
  const color = colorFromLabel(variant.label);

  const areaOf = (key: string): Area | undefined =>
    fields.find((f) => f.key === key)?.areas.find((area) => area.id === areaIds[key]);
  const placed = fields.flatMap((field) => {
    const area = areaOf(field.key);
    return area ? [{ field, area, file: art[field.key] }] : [];
  });

  /** Takes a file for a side, or clears the side when there is none or it will not do. */
  function choose(key: string, input: HTMLInputElement, file: File | null) {
    const before = art[key];
    if (before) URL.revokeObjectURL(before.url);

    const refuse = (problem?: string) => {
      // The input is what gets posted, so it is emptied along with the preview.
      input.value = "";
      setArt((all) => ({ ...all, [key]: undefined }));
      setArtErrors((all) => ({ ...all, [key]: problem }));
    };

    const problem = file ? artworkProblem(file) : null;
    if (!file || problem) return refuse(problem ?? undefined);

    const url = URL.createObjectURL(file);
    setArt((all) => ({ ...all, [key]: { url, name: file.name } }));
    setArtErrors((all) => ({ ...all, [key]: undefined }));
    setNotice(null);
    setSide(key);

    // The pixel size, for the print-quality hint. A file that will not decode
    // is not artwork whatever it is called, and the server would refuse it.
    createImageBitmap(file).then(
      (bitmap) => {
        const { width, height } = bitmap;
        bitmap.close();
        setArt((all) =>
          all[key]?.url === url ? { ...all, [key]: { url, name: file.name, width, height } } : all,
        );
      },
      () => {
        URL.revokeObjectURL(url);
        refuse("That file could not be opened as an image. Export it again and choose the new file.");
      },
    );
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    // Dispatched by hand rather than left to <form action>: React resets a
    // form after its action, which would empty the file inputs while the
    // previews still showed them, and the next "Add to cart" would post nothing.
    event.preventDefault();
    if (!placed.some((print) => print.file)) {
      setNotice("Upload your artwork first: this is printed to order.");
      return;
    }
    setNotice(null);
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  }

  const message = notice ?? state.message;
  const added = !notice && state.ok === true;

  return (
    <div className="cz lg:grid lg:grid-cols-[minmax(0,11fr)_minmax(0,9fr)] lg:gap-x-12 xl:gap-x-16">
      <noscript>
        <style dangerouslySetInnerHTML={{ __html: NO_SCRIPT_CSS }} />
      </noscript>

      {/*
       * Stuck to the top while the form scrolls under it, on a phone as well
       * as beside the form on a desktop: choosing a colour or a file four
       * fields down is pointless if the product it changes is off screen. Not
       * on a short viewport, where it would leave no room for the form.
       */}
      <div className="cz-view top-[var(--hh,4.25rem)] z-10 -mx-[var(--gut,1rem)] bg-background px-[var(--gut,1rem)] pb-3 max-lg:border-b max-lg:border-border-subtle lg:top-24 lg:mx-0 lg:self-start lg:px-0 [@media(min-height:700px)]:sticky">
        <Viewer
          mockup={product.mockup}
          side={side}
          onSide={setSide}
          color={color}
          label={product.options.length > 0 ? `${product.name}, ${variant.label}` : product.name}
          prints={placed.flatMap(({ field, area, file }) =>
            file ? [{ side: field.key, src: file.url, x: area.x, y: area.y, w: area.w, h: area.h }] : [],
          )}
          // Where the print will go, until there is a print to show there.
          guides={placed.flatMap(({ field, area, file }) =>
            file
              ? []
              : [{ side: field.key, label: area.name, x: area.x, y: area.y, w: area.w, h: area.h }],
          )}
        />
      </div>

      <div className="mt-8 space-y-8 lg:mt-0">
        {header}

        <form action={formAction} onSubmit={onSubmit} className="space-y-9">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <p className="font-display text-4xl text-ink">{money(variant.priceMinor)}</p>
            <p className="text-ink-soft">each</p>
            {onSale && variant.compareAtMinor !== null ? (
              <>
                <s className="text-ink-soft">{money(variant.compareAtMinor)}</s>
                <span className="bg-yellow px-2 py-0.5 text-sm font-bold text-black">
                  Save {money(variant.compareAtMinor - variant.priceMinor)}
                </span>
              </>
            ) : null}
          </div>

          {/* Before the hidden field on purpose: with scripting off this
              select exists and is the first `variantId` in the post; with it
              on, <noscript> is inert text and the hidden field is the only one. */}
          {product.variants.length > 1 ? (
            <noscript>
              <label className="block space-y-2">
                <span className={LABEL}>Option</span>
                <select
                  name="variantId"
                  defaultValue={variant.id}
                  className="block h-12 w-full bg-surface px-3 text-ink inset-ring-2 inset-ring-border-subtle"
                >
                  {product.variants.map((v) => (
                    <option key={v.id} value={v.id} disabled={product.trackInventory && v.stock <= 0}>
                      {v.label} ({money(v.priceMinor)} each)
                    </option>
                  ))}
                </select>
              </label>
            </noscript>
          ) : null}
          <input type="hidden" name="variantId" value={variant.id} />

          {product.options.map((option) => {
            const chosen = option.values.find((value) => value.id === selection[option.id]);
            return (
              <fieldset key={option.id} className="js-only space-y-3">
                <legend className={LABEL}>
                  {option.name}
                  {chosen ? <span className="font-normal text-ink-soft">: {chosen.value}</span> : null}
                </legend>
                <div className="flex flex-wrap gap-2">
                  {option.values.map((value) => {
                    const target = variantFor(product.variants, optionIds, selection, option.id, value.id);
                    const gone = target !== null && product.trackInventory && target.stock <= 0;
                    const swatch = colorFromLabel(value.value);
                    return (
                      <label key={value.id} className="relative">
                        <input
                          type="radio"
                          name={`option.${option.id}`}
                          value={value.id}
                          checked={selection[option.id] === value.id}
                          disabled={target === null}
                          onChange={() => target && setSelection(target.selection)}
                          className={RADIO}
                        />
                        <span
                          className={CHIP}
                          title={target === null ? `Not made in ${value.value} with the other options chosen` : undefined}
                        >
                          {swatch ? (
                            <span
                              aria-hidden="true"
                              className="size-4 ring-1 ring-current/40"
                              style={{ background: swatch }}
                            />
                          ) : null}
                          {value.value}
                          {gone ? <span className="text-sm font-normal">(sold out)</span> : null}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}

          <section aria-labelledby="artwork-heading" className="space-y-5">
            <div className="space-y-1.5">
              <h2 id="artwork-heading" className="text-3xl text-ink">
                Your artwork
              </h2>
              <p className="text-ink-soft">
                PNG, JPEG or WebP, up to {ARTWORK_MAX_BYTES / (1024 * 1024)} MB a file.
                {fields.length > 2 ? " Print one side or several." : fields.length > 1 ? " Print one side or both." : ""}
              </p>
            </div>

            {fields.map((field) => (
              <ArtworkField
                key={field.key}
                side={field.key}
                // One side needs no name: the heading above already says it.
                label={fields.length > 1 ? field.label : null}
                areas={field.areas}
                areaId={areaIds[field.key]}
                mockup={product.mockup}
                color={color}
                file={art[field.key]}
                problem={
                  artErrors[field.key] ??
                  (notice ? undefined : (state.errors?.[`art.${field.key}`] ?? state.errors?.[`area.${field.key}`]))
                }
                onFile={(input, file) => choose(field.key, input, file)}
                onArea={(id) => {
                  setAreaIds((all) => ({ ...all, [field.key]: id }));
                  setSide(field.key);
                }}
              />
            ))}
          </section>

          <div className="space-y-3">
            <label htmlFor="job-qty" className={`block ${LABEL}`}>
              Quantity
            </label>
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
              <Quantity id="job-qty" min={min} max={Math.max(variant.max, min)} onQty={setQty} />
              <p className="js-only text-right">
                <span className="block text-sm text-ink-soft">
                  {held} at {money(unit)}
                </span>
                <span className="font-display text-3xl text-ink">{money(held * unit)}</span>
              </p>
            </div>
            <p className="text-[.9375rem] text-ink-soft">
              {min > 1 ? `Minimum order ${min}. ` : ""}
              {variant.max >= min ? `Up to ${variant.max.toLocaleString(locale)} in one order.` : ""}
            </p>
            <BulkPrices
              breaks={product.priceBreaks}
              priceMinor={variant.priceMinor}
              qty={held}
              currency={currency}
              locale={locale}
            />
          </div>

          <div className="space-y-3">
            <label htmlFor="job-notes" className={`block ${LABEL}`}>
              Notes to the print room <span className="font-normal text-ink-soft">(optional)</span>
            </label>
            <textarea
              id="job-notes"
              name="notes"
              rows={3}
              maxLength={JOB_NOTES_MAX}
              placeholder="A colour to match, how the artwork should sit, anything the press operator should know."
              className="block w-full bg-surface p-3 text-ink inset-ring-2 inset-ring-border-subtle placeholder:text-ink-faint"
            />
          </div>

          {/* The job ticket: paper, because it is the sheet that goes to the press. */}
          <section aria-labelledby="job-heading" className="js-only crop ring-k bar-cmyk m-4 bg-paper p-5 text-black">
            <h2 id="job-heading" className="text-2xl">
              Your job
            </h2>
            <dl className="mt-3 divide-y divide-black/15 text-[.9375rem]">
              {product.options.map((option) => (
                <TicketRow key={option.id} term={option.name}>
                  {option.values.find((value) => value.id === selection[option.id])?.value}
                </TicketRow>
              ))}
              {placed.map(({ field, area, file }) => (
                <TicketRow key={field.key} term={field.label}>
                  {file ? (
                    <>
                      {fields.length > 1 || field.areas.length > 1 ? `${area.name}, ` : ""}
                      <span className="break-all">{file.name}</span>
                    </>
                  ) : (
                    <span className="font-normal text-black/70">No artwork</span>
                  )}
                </TicketRow>
              ))}
              <TicketRow term="Quantity">{held}</TicketRow>
              <div className="flex items-baseline justify-between gap-4 pt-3">
                <dt className="font-bold">Total</dt>
                <dd className="font-display text-3xl">{money(held * unit)}</dd>
              </div>
            </dl>
          </section>

          <div className="space-y-6">
            {soldOut || short ? (
              <Flag ink="bg-yellow">
                {soldOut
                  ? product.options.length > 0
                    ? "This option is sold out. Choose another above."
                    : "This product is sold out."
                  : `Only ${variant.max} can be ordered, which is under the minimum order of ${min}.`}
              </Flag>
            ) : (
              <button type="submit" disabled={pending} className="btn w-full">
                {pending ? "Adding to cart..." : "Add to cart"}
              </button>
            )}

            <div aria-live="polite">
              {message ? (
                <p className={`ring-k px-4 py-3 font-medium text-black ${added ? "bg-cyan" : "bg-magenta"}`}>
                  {message}{" "}
                  {added ? (
                    <Link href="/cart" className="font-bold underline underline-offset-2">
                      View cart
                    </Link>
                  ) : null}
                </p>
              ) : null}
            </div>

            <p className="text-sm text-ink-soft">
              {smallPrint ? `${smallPrint} ` : ""}SKU {variant.sku}
            </p>
          </div>
        </form>
      </div>
    </div>
  );
}

function TicketRow({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-2">
      <dt className="shrink-0 text-black/70">{term}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}

/**
 * One side's artwork: the file, and where on that side it goes.
 *
 * The file input is real and stays in the form -- it is what gets posted. The
 * button is its label, the drop target hands a dropped file to it, and the
 * thumbnail is drawn from it.
 *
 * Placement is only a question when the side has more than one area. A mug
 * has one, so it sends that area's id without asking.
 */
function ArtworkField({
  side,
  label,
  areas,
  areaId,
  mockup,
  color,
  file,
  problem,
  onFile,
  onArea,
}: {
  side: string;
  label: string | null;
  areas: Area[];
  areaId: string;
  mockup: string;
  color: string | null;
  file: Art | undefined;
  problem: string | undefined;
  onFile: (input: HTMLInputElement, file: File | null) => void;
  onArea: (id: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const longEdge = file?.width && file.height ? Math.max(file.width, file.height) : null;

  return (
    <fieldset aria-label={label ? undefined : "Artwork"} className="space-y-3 border-t border-border-subtle pt-5">
      {label ? <legend className={`float-left w-full pb-3 ${LABEL}`}>{label}</legend> : null}

      <div
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          const dropped = event.dataTransfer.files[0];
          if (!dropped || !input.current) return;
          // One file, whatever was dropped: a side takes one print.
          const one = new DataTransfer();
          one.items.add(dropped);
          input.current.files = one.files;
          onFile(input.current, dropped);
        }}
        className={`clear-both flex min-h-28 flex-wrap items-center gap-4 p-4 outline-2 -outline-offset-2 outline-dashed ${over ? "bg-surface-raised outline-cyan" : "bg-surface outline-border-subtle"}`}
      >
        {file ? (
          <>
            {/* A blob: URL of the chosen file; next/image has nothing to optimise. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={file.url} alt="" className="size-20 shrink-0 bg-paper object-contain" />
            <p className="min-w-0 flex-1 basis-40">
              <span className="block font-medium break-all text-ink">{file.name}</span>
              {file.width && file.height ? (
                <span className="text-sm text-ink-soft">
                  {file.width} x {file.height} px
                </span>
              ) : null}
            </p>
          </>
        ) : (
          <p className="js-only min-w-0 flex-1 basis-40 text-ink-soft">Drop your artwork here, or</p>
        )}

        <div className="flex flex-wrap gap-2">
          <label className="btn btn--ghost btn--sm has-focus-visible:outline-3 has-focus-visible:outline-offset-3 has-focus-visible:outline-yellow">
            {file ? "Replace" : "Upload artwork"}
            <input
              ref={input}
              type="file"
              name={`art.${side}`}
              accept={ARTWORK_ACCEPT}
              aria-label={`${file ? "Replace" : "Upload"} artwork${label ? ` for the ${label.toLowerCase()}` : ""}`}
              onChange={(event) => onFile(event.currentTarget, event.currentTarget.files?.[0] ?? null)}
              className="nojs-file sr-only"
            />
          </label>
          {file ? (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => input.current && onFile(input.current, null)}
            >
              Remove
            </button>
          ) : null}
        </div>
      </div>

      {problem ? <Flag ink="bg-magenta">{problem}</Flag> : null}
      {longEdge !== null && longEdge < SHARP_EDGE_PX ? (
        <Flag ink="bg-yellow">
          This image is {longEdge} px on its long edge and may print soft. {SHARP_EDGE_PX} px or more is
          safer. You can still order it as it is.
        </Flag>
      ) : null}

      {areas.length > 1 ? (
        <fieldset className="space-y-2.5">
          <legend className="float-left w-full pb-2.5 text-[.9375rem] text-ink-soft">Where it prints</legend>
          <div className="clear-both grid grid-cols-3 gap-2">
            {areas.map((area) => (
              <label key={area.id} className="relative">
                <input
                  type="radio"
                  name={`area.${side}`}
                  value={area.id}
                  checked={area.id === areaId}
                  onChange={() => onArea(area.id)}
                  className={RADIO}
                />
                <span
                  className={`block h-full px-2 pt-1 pb-2.5 text-center text-sm font-medium text-ink inset-ring-2 inset-ring-border-subtle peer-checked:inset-ring-cyan peer-hover:inset-ring-ink peer-checked:peer-hover:inset-ring-cyan ${FOCUS}`}
                >
                  <span className="relative mx-auto block max-w-24">
                    <MockupView mockup={mockup} side={side} color={color} className="w-full" />
                    <span
                      className="absolute bg-cyan"
                      style={{
                        left: `${area.x / 10}%`,
                        top: `${area.y / 10}%`,
                        width: `${area.w / 10}%`,
                        height: `${area.h / 10}%`,
                      }}
                    />
                  </span>
                  {area.name}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : (
        <input type="hidden" name={`area.${side}`} value={areas[0].id} />
      )}
    </fieldset>
  );
}
