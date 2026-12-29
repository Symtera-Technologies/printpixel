import { useId } from "react";
import { getMockup, type Rect } from "@/lib/mockups";
import { DRAWINGS } from "./mockups/drawings";
import { CYAN, luminance, PAPER, toneOf } from "./mockups/tone";

/**
 * A product drawn with its artwork in place.
 *
 * One inline SVG on the mockup's 1000 x 1000 canvas. No state, no effects and
 * no "use client", so the product page, the cart, the receipt, the admin and
 * the client-side customiser all draw a job with the same component and the
 * same numbers. The drawings themselves are in ./mockups/drawings.tsx.
 *
 * The one hook is useId, which also runs in a Server Component: the clip path
 * needs an id, and a page lists many of these.
 */

/** Artwork placed on a side. `src` is a /media/artwork/... path or a blob: URL. */
export type MockupPrint = Rect & { side: string; src: string };

/** A print area to outline (customiser and admin editor), not to fill. */
export type MockupGuide = Rect & { side: string; label?: string };

export type MockupViewProps = {
  /** A key of MOCKUPS; unknown or null draws the generic sheet. */
  mockup: string | null | undefined;
  /** Side key to draw. Defaults to the mockup's first side. */
  side?: string;
  /** #rrggbb tint for tintable mockups (the chosen variant's colour). */
  color?: string | null;
  /** Only the prints whose `side` matches are drawn. */
  prints?: MockupPrint[];
  guides?: MockupGuide[];
  /** Draw only this strip of the canvas (MockupDef.band), not the whole square. */
  band?: { y: number; h: number };
  className?: string;
  /** Accessible name. Left out, the drawing is decorative. */
  title?: string;
};

export function MockupView({
  mockup,
  side,
  color,
  prints = [],
  guides = [],
  band,
  className,
  title,
}: MockupViewProps) {
  const def = getMockup(mockup);
  const shown = side ?? def?.sides[0]?.key ?? "front";
  const tone = toneOf(def?.tintable ? color : null);
  const drawing = DRAWINGS[def?.key ?? "sheet"](tone, shown);
  const clip = useId();

  const placed = (blend?: "multiply") =>
    prints
      .filter((print) => print.side === shown)
      .map((print, index) => (
        <image
          key={index}
          href={print.src}
          x={print.x}
          y={print.y}
          width={print.w}
          height={print.h}
          // Fitted inside the area and centred: never cropped or stretched.
          preserveAspectRatio="xMidYMid meet"
          style={blend ? { mixBlendMode: blend } : undefined}
        />
      ));

  let product;
  if (drawing.photo) {
    const { href, x, y, w, h, gain, floor = 0 } = drawing.photo;
    const shot = { href, x, y, width: w, height: h };
    // How much light a dark colour picks up from the photograph: black the
    // most, a mid red very little, or it washes out.
    const lift = !gain && tone.dark ? 0.2 * (1 - luminance(tone.fill) / 0.55) : 0;
    const art = placed();
    product = (
      <>
        <mask id={clip} style={{ maskType: "alpha" }}>
          <image {...shot} />
        </mask>
        {lift ? (
          // Only the brightest of the photograph: what a black shirt shows of its folds.
          // Blurred first, or the weave is amplified with them and a thumbnail comes out speckled.
          <filter id={`${clip}l`} colorInterpolationFilters="sRGB">
            <feGaussianBlur stdDeviation="7" />
            <feComponentTransfer>
              <feFuncR type="linear" slope="4" intercept="-3" />
              <feFuncG type="linear" slope="4" intercept="-3" />
              <feFuncB type="linear" slope="4" intercept="-3" />
            </feComponentTransfer>
          </filter>
        ) : null}
        {gain && art.length ? (
          <>
            {/* The artwork's own outline: the shading is for the print, not for the cloth around it. */}
            <mask id={`${clip}a`} style={{ maskType: "alpha" }}>
              {art}
            </mask>
            {/* The photograph in grey, lifted until lit cloth is white: what is left is its folds.
                Blurred after the lift, not before: a black shirt has four or five levels of
                grey to its name and a blur rounds to whole levels again, so lifting a blurred
                photograph prints as blotches. */}
            <filter id={`${clip}s`} colorInterpolationFilters="sRGB">
              <feColorMatrix
                type="matrix"
                values={`${[0, 1, 2].map(() => `${0.2126 * gain} ${0.7152 * gain} ${0.0722 * gain} 0 ${floor}`).join(" ")} 0 0 0 1 0`}
              />
              <feGaussianBlur stdDeviation="8" />
            </filter>
          </>
        ) : null}
        <g mask={`url(#${clip})`}>
          {gain ? (
            <>
              {/*
               * Photographed in this colour, so the photograph is shown as it
               * is. A dark shirt is printed over a white base: the artwork
               * goes on at full strength and only takes the folds.
               */}
              <image {...shot} />
              {art.length ? (
                <g mask={`url(#${clip}a)`}>
                  {art}
                  <image {...shot} filter={`url(#${clip}s)`} style={{ mixBlendMode: "multiply" }} />
                </g>
              ) : null}
            </>
          ) : (
            <>
              {/*
               * Photographed in white, so its colour is a flat fill and the
               * photograph is multiplied over everything: one layer gives the
               * cloth and the ink the same folds and seams. White in the
               * artwork comes out as white cotton on a white shirt, and as a
               * white print on a coloured one.
               */}
              <rect width="1000" height="1000" fill={tone.fill === PAPER ? "#fff" : tone.fill} />
              {lift ? (
                <image {...shot} filter={`url(#${clip}l)`} opacity={lift} style={{ mixBlendMode: "screen" }} />
              ) : null}
              {art}
              <image {...shot} style={{ mixBlendMode: "multiply" }} />
            </>
          )}
        </g>
      </>
    );
  } else {
    product = (
      <>
        <clipPath id={clip}>
          <path d={drawing.body} />
        </clipPath>

        {drawing.under}
        <path
          d={drawing.body}
          fill="none"
          stroke={tone.line}
          strokeWidth="6"
          strokeLinejoin="round"
        />
        {/*
         * The fill is inside the clipped group on purpose. A clipped group is
         * its own blending layer, so artwork multiplies against whatever shares
         * the group with it -- the product, if the product is in here.
         */}
        <g clipPath={`url(#${clip})`}>
          <path d={drawing.body} fill={tone.fill} />
          {drawing.detail}
          {placed(tone.blend === "multiply" ? "multiply" : undefined)}
        </g>
        {drawing.over}
      </>
    );
  }

  return (
    <svg
      viewBox={band ? `0 ${band.y} 1000 ${band.h}` : "0 0 1000 1000"}
      className={className}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {product}

      {guides
        .filter((guide) => guide.side === shown)
        .map((guide, index) => {
          // The name sits above the outline, or inside it at the top edge.
          const tagY = guide.y >= 50 ? guide.y - 46 : guide.y + 4;
          return (
            <g key={index}>
              <rect
                x={guide.x}
                y={guide.y}
                width={guide.w}
                height={guide.h}
                fill="none"
                stroke={CYAN}
                strokeWidth="5"
                strokeDasharray="16 10"
              />
              {guide.label ? (
                <>
                  <rect
                    x={guide.x - 2.5}
                    y={tagY}
                    width={guide.label.length * 15 + 28}
                    height="42"
                    fill={CYAN}
                  />
                  <text x={guide.x + 11} y={tagY + 30} fontSize="28" fontWeight="700" fill="#000">
                    {guide.label}
                  </text>
                </>
              ) : null}
            </g>
          );
        })}
    </svg>
  );
}
