import type { ReactNode } from "react";
import { COLOR_HEX, MOCKUPS, type MockupKey, type Rect } from "@/lib/mockups";
import { PAPER, toneOf, type Tone } from "./tone";

/**
 * The products, on the mockup's 1000 x 1000 canvas.
 *
 * What a shop sells off the shelf is a photograph: the T-shirt, polo shirt,
 * hoodie, cap, mug, bottle and pen (see SHOTS). What is made to order is
 * drawn: flat vector shapes in the site's own manner, a paper-coloured object
 * with shade laid on in hard-edged pieces, no gradients. Either way it is
 * fitted to the default rectangles in lib/mockups.ts, so moving a shape or a
 * photograph here means moving its rectangles there.
 *
 * Server-safe: plain functions returning SVG, no hooks.
 */

export type Drawing =
  | {
      /** The printable piece: filled with the tint, and what artwork is clipped to. */
      body: string;
      /** Pieces behind the body: a handle, a hood, a brim. */
      under?: ReactNode;
      /** Shade and seams on the body. Clipped to it, and printed over. */
      detail?: ReactNode;
      /** What sits on top of a print: a mug's rim, a banner's eyelets. */
      over?: ReactNode;
      photo?: undefined;
    }
  | {
      /**
       * A photograph in place of a drawing, on a transparent ground, and
       * where it sits on the canvas. Without `gain` it is the product in
       * white: MockupView tints it and lays the artwork into its folds. With
       * `gain` it is the product in the colour asked for and is shown as it
       * is; `gain` is what lifts its lit cloth to white (1 over that cloth's
       * brightness), which leaves the folds a print on it carries. `floor`
       * is the least light a print keeps: glossy plastic mirrors the dark
       * room in a stripe that is black in the photograph, and ink is not.
       */
      photo: Rect & { href: string; gain?: number; floor?: number };
    };

/** A solid piece: the rim outside its edge, the fill, and a flat shade over it. */
function Piece({ d, tone, shade = 0 }: { d: string; tone: Tone; shade?: number }) {
  return (
    <>
      <path
        d={d}
        fill={tone.fill}
        stroke={tone.line}
        strokeWidth="6"
        strokeLinejoin="round"
        paintOrder="stroke"
      />
      {shade ? <path d={d} fill="#000" opacity={shade} /> : null}
    </>
  );
}

/** A piece that is a thick line: a handle, a strap. */
function Strap({ d, tone, width, shade = 0 }: { d: string; tone: Tone; width: number; shade?: number }) {
  return (
    <g fill="none">
      <path d={d} stroke={tone.line} strokeWidth={width + 6} />
      <path d={d} stroke={tone.fill} strokeWidth={width} />
      {shade ? <path d={d} stroke="#000" strokeOpacity={shade} strokeWidth={width} /> : null}
    </g>
  );
}

function Shade({ d, by }: { d: string; by: number }) {
  return <path d={d} fill="#000" opacity={by} />;
}

function Seam({ d, tone, width = 3 }: { d: string; tone: Tone; width?: number }) {
  return (
    <path
      d={d}
      fill="none"
      stroke={tone.line}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

/**
 * Trim marks standing clear of a cut sheet's corners. In the page's text
 * colour rather than the product's, because they sit on the page.
 */
function CropMarks({ x0, y0, x1, y1 }: { x0: number; y0: number; x1: number; y1: number }) {
  const d = [
    [x0, y0, -1, -1],
    [x1, y0, 1, -1],
    [x0, y1, -1, 1],
    [x1, y1, 1, 1],
  ]
    .map(([x, y, sx, sy]) => `M ${x + sx * 14} ${y} h ${sx * 34} M ${x} ${y + sy * 14} v ${sy * 34}`)
    .join(" ");
  return <path d={d} fill="none" stroke="currentColor" strokeOpacity=".6" strokeWidth="3" />;
}

const ring = (cx: number, cy: number, rx: number, ry = rx) =>
  `M ${cx - rx} ${cy} a ${rx} ${ry} 0 1 0 ${2 * rx} 0 a ${rx} ${ry} 0 1 0 ${-2 * rx} 0 Z`;

// Metal and plastic parts keep one neutral whatever colour the product is.
const STEEL = toneOf(PAPER);

/** Where every T-shirt photograph sits: all six are cut to one frame. */
const TEE: Rect = { x: 60, y: 84, w: 880, h: 831 };

/**
 * The photographed products (public/brand/mockups), by file name: where each
 * photograph sits on the canvas and, for one taken in a dark colour, its gain
 * (see Drawing). "hoodie-front" is the white hoodie, the one that is tinted;
 * "hoodie-navy-front" is the navy one, shown as it is.
 *
 * Each is cut to its own outline and placed so the default rectangles in
 * lib/mockups.ts land where those prints sit on the real product, whichever
 * colour is showing. The white T-shirt's back is its front mirrored with the
 * collar redrawn. The bottle and the pen were photographed only in black, so
 * their pale versions are made from that photograph (the bottle's lid is left
 * black, as on the real thing). The pen is a close-up, from its tip to the
 * start of its clip, fading out: whole, an 11:1 pen is too thin for a print
 * on its barrel to be seen.
 */
const SHOTS: Record<string, Rect & { gain?: number; floor?: number }> = {
  "tshirt-front": TEE,
  "tshirt-back": TEE,
  "tshirt-navy-front": { ...TEE, gain: 6.2 },
  "tshirt-navy-back": { ...TEE, gain: 6.2 },
  "tshirt-black-front": { ...TEE, gain: 8 },
  "tshirt-black-back": { ...TEE, gain: 8 },

  "polo-front": { x: 153, y: 70, w: 694, h: 860 },
  "polo-back": { x: 172, y: 70, w: 656, h: 860 },
  "polo-navy-front": { x: 114, y: 70, w: 772, h: 860, gain: 8.1 },
  "polo-navy-back": { x: 99, y: 70, w: 802, h: 860, gain: 7.7 },
  "polo-black-front": { x: 109, y: 70, w: 782, h: 860, gain: 10 },
  "polo-black-back": { x: 102, y: 70, w: 797, h: 860, gain: 11.7 },

  "hoodie-front": { x: 154, y: 60, w: 693, h: 880 },
  "hoodie-back": { x: 13, y: 60, w: 973, h: 880 },
  "hoodie-navy-front": { x: 148, y: 60, w: 704, h: 880, gain: 7.4 },
  "hoodie-navy-back": { x: 124, y: 60, w: 752, h: 880, gain: 7.6 },
  "hoodie-black-front": { x: 172, y: 60, w: 657, h: 880, gain: 9.2 },
  "hoodie-black-back": { x: 37, y: 60, w: 927, h: 880, gain: 8.5 },

  "cap-front": { x: 120, y: 150, w: 760, h: 698 },
  "cap-side": { x: 50, y: 273, w: 900, h: 453 },
  "cap-back": { x: 120, y: 190, w: 760, h: 601 },
  "cap-black-front": { x: 120, y: 152, w: 760, h: 694, gain: 11 },
  "cap-black-side": { x: 50, y: 268, w: 900, h: 463, gain: 11 },
  "cap-black-back": { x: 120, y: 190, w: 760, h: 628, gain: 9.5 },

  "mug-wrap": { x: 100, y: 128, w: 800, h: 744 },

  "bottle-wrap": { x: 366, y: 50, w: 268, h: 900 },
  "bottle-black-wrap": { x: 366, y: 50, w: 268, h: 900, gain: 8.5 },

  "pen-barrel": { x: 40, y: 436, w: 960, h: 107 },
  "pen-black-barrel": { x: 40, y: 436, w: 960, h: 107, gain: 3.6, floor: 0.55 },
};

/** The colours a product may have been photographed in, by tint. */
const SHOT_COLOUR: Record<string, string> = {
  [COLOR_HEX.navy]: "navy-",
  [COLOR_HEX.black]: "black-",
};

/** A photographed product: the photograph taken in this colour, or the pale one to tint. */
const shot = (mockup: MockupKey) => (tone: Tone, side: string): Drawing => {
  // A side the mockup no longer has is shown as its first.
  const shown = `${mockup}-${side}` in SHOTS ? side : MOCKUPS[mockup].sides[0].key;
  const own = `${mockup}-${SHOT_COLOUR[tone.fill] ?? ""}${shown}`;
  const name = own in SHOTS ? own : `${mockup}-${shown}`;
  return { photo: { href: `/brand/mockups/${name}.webp`, ...SHOTS[name] } };
};

export const DRAWINGS: Record<MockupKey, (tone: Tone, side: string) => Drawing> = {
  tshirt: shot("tshirt"),
  polo: shot("polo"),
  hoodie: shot("hoodie"),
  cap: shot("cap"),
  mug: shot("mug"),
  bottle: shot("bottle"),
  pen: shot("pen"),

  tote: (tone) => ({
    body: "M 232 340 H 768 L 780 900 H 220 Z",
    under: (
      <>
        <Strap d="M 392 348 C 392 130 608 130 608 348" tone={tone} width={30} shade={0.28} />
        <Strap d="M 352 348 C 352 60 648 60 648 348" tone={tone} width={32} shade={0.05} />
      </>
    ),
    detail: (
      <>
        <Shade d="M 728 340 H 790 V 900 H 716 Z" by={0.07} />
        <Shade d="M 210 870 H 790 V 900 H 210 Z" by={0.06} />
        <Seam d="M 226 374 H 774 M 336 344 H 368 V 396 H 336 Z M 632 344 H 664 V 396 H 632 Z" tone={tone} />
      </>
    ),
  }),

  // A lid seen from straight above: the top face, and the sides falling away.
  box: (tone) => ({
    body: "M 170 170 H 830 V 830 H 170 Z",
    under: (
      <>
        <Piece d="M 140 140 H 860 V 860 H 140 Z" tone={tone} />
        <Shade d="M 140 140 L 170 170 V 830 L 140 860 Z" by={0.08} />
        <Shade d="M 860 140 L 830 170 V 830 L 860 860 Z" by={0.22} />
        <Shade d="M 140 860 L 170 830 H 830 L 860 860 Z" by={0.34} />
      </>
    ),
  }),

  // Cards are sold by the stack, so the one on top sits on two more.
  card: (tone) => ({
    body: "M 110 275 H 890 V 725 H 110 Z",
    under: (
      <>
        <Piece d="M 134 299 H 914 V 749 H 134 Z" tone={tone} shade={0.34} />
        <Piece d="M 122 287 H 902 V 737 H 122 Z" tone={tone} shade={0.18} />
      </>
    ),
  }),

  sheet: () => ({
    body: "M 220 105 H 780 V 895 H 220 Z",
    under: <CropMarks x0={220} y0={105} x1={780} y1={895} />,
  }),

  banner: (tone) => ({
    body: "M 80 330 H 920 V 670 H 80 Z",
    under: (
      <path
        d="M 104 354 L 24 268 M 896 354 L 976 268 M 104 646 L 24 732 M 896 646 L 976 732"
        fill="none"
        stroke="currentColor"
        strokeOpacity=".6"
        strokeWidth="5"
      />
    ),
    detail: <Seam d="M 96 346 H 904 V 654 H 96 Z" tone={tone} width={2} />,
    over: [104, 500, 896].flatMap((x) =>
      [354, 646].map((y) => (
        <g key={`${x}-${y}`}>
          <path d={ring(x, y, 12)} fill={PAPER} stroke="#000" strokeOpacity=".6" strokeWidth="4" />
          <path d={ring(x, y, 5)} fill="#000" />
        </g>
      )),
    ),
  }),

  // A roll-up stand: the printed panel between its top rail and its cassette.
  standee: () => ({
    body: "M 345 70 H 655 V 850 H 345 Z",
    under: (
      <>
        <Piece d="M 333 50 H 667 V 74 H 333 Z" tone={STEEL} shade={0.3} />
        <Piece d="M 300 900 H 372 V 922 H 300 Z M 628 900 H 700 V 922 H 628 Z" tone={STEEL} shade={0.55} />
        <Piece d="M 312 846 H 688 V 904 H 312 Z" tone={STEEL} shade={0.42} />
      </>
    ),
  }),

  square: (tone) => ({
    body: "M 150 150 H 850 V 770 L 770 850 H 150 Z",
    under: <CropMarks x0={150} y0={150} x1={850} y1={850} />,
    // The corner turned up, showing the back of the stock.
    over: <Piece d="M 770 850 L 850 770 H 770 Z" tone={tone} shade={0.2} />,
  }),

  round: (tone) => ({
    body: ring(500, 493, 350),
    // The same disc a little lower: its thickness.
    under: <Piece d={ring(500, 507, 350)} tone={tone} shade={0.36} />,
  }),
};
