/**
 * The built-in mockups: what the customiser draws a product on, which sides it
 * has, and where artwork goes by default.
 *
 * Pure data with no imports, so the server, the client customiser, the seed
 * and the admin all read the same numbers. The drawings and photographs live
 * in components/store/mockups/drawings.tsx and are fitted to these rectangles.
 *
 * Every rectangle is in units of the mockup's 1000 x 1000 canvas. Artwork is
 * fitted INSIDE its rectangle (contain, centred), never cropped or stretched.
 *
 * `Product.mockup` holds a key of MOCKUPS. A product's real print areas are
 * PrintArea rows, created from `areas` here when an admin picks a mockup and
 * editable afterwards -- so these are defaults, not the law.
 */

export type Rect = { x: number; y: number; w: number; h: number };

export type MockupArea = Rect & { name: string };

export type MockupSide = {
  /** Stored in PrintArea.side. Lowercase, stable: renaming one orphans rows. */
  key: string;
  label: string;
  areas: MockupArea[];
};

export type MockupDef = {
  label: string;
  /** True when the drawing takes the chosen variant's colour (garments, mugs). */
  tintable: boolean;
  /**
   * For a product far wider than it is tall (a pen): the strip of the canvas
   * it lies in. The product page shows that strip across the whole column,
   * not a square the product would be lost in, so a print area placed
   * outside the strip is not seen there.
   */
  band?: { y: number; h: number };
  sides: MockupSide[];
};

const FULL: Rect = { x: 150, y: 150, w: 700, h: 700 };

export const MOCKUPS = {
  tshirt: {
    label: "T-shirt",
    tintable: true,
    sides: [
      {
        key: "front",
        label: "Front",
        areas: [
          // The wearer's left chest is on the viewer's right.
          { name: "Left chest", x: 555, y: 285, w: 130, h: 130 },
          { name: "Centre chest", x: 375, y: 280, w: 250, h: 200 },
          { name: "Full front", x: 330, y: 270, w: 340, h: 440 },
        ],
      },
      {
        key: "back",
        label: "Back",
        areas: [
          { name: "Upper back", x: 400, y: 215, w: 200, h: 110 },
          { name: "Centre back", x: 375, y: 280, w: 250, h: 200 },
          { name: "Full back", x: 330, y: 250, w: 340, h: 460 },
        ],
      },
    ],
  },
  polo: {
    label: "Polo shirt",
    tintable: true,
    sides: [
      {
        key: "front",
        label: "Front",
        areas: [
          // Either side of the placket, and under it.
          { name: "Left chest", x: 550, y: 260, w: 120, h: 120 },
          { name: "Right chest", x: 330, y: 260, w: 120, h: 120 },
          { name: "Centre front", x: 360, y: 420, w: 280, h: 300 },
        ],
      },
      {
        key: "back",
        label: "Back",
        areas: [
          { name: "Upper back", x: 400, y: 170, w: 200, h: 100 },
          { name: "Centre back", x: 375, y: 250, w: 250, h: 200 },
          { name: "Full back", x: 340, y: 210, w: 320, h: 460 },
        ],
      },
    ],
  },
  hoodie: {
    label: "Hoodie",
    tintable: true,
    sides: [
      {
        key: "front",
        label: "Front",
        areas: [
          { name: "Left chest", x: 555, y: 290, w: 120, h: 120 },
          // Between the ends of the cords and the pocket.
          { name: "Centre chest", x: 360, y: 432, w: 280, h: 140 },
        ],
      },
      {
        key: "back",
        label: "Back",
        // Both start below the hood, which hangs a third of the way down.
        areas: [
          { name: "Centre back", x: 375, y: 400, w: 250, h: 200 },
          { name: "Full back", x: 335, y: 380, w: 330, h: 420 },
        ],
      },
    ],
  },
  cap: {
    label: "Cap",
    tintable: true,
    sides: [
      {
        key: "front",
        label: "Front",
        areas: [{ name: "Front panel", x: 350, y: 355, w: 300, h: 175 }],
      },
      {
        key: "side",
        label: "Side",
        // The cap faces left, so this is the wearer's left.
        areas: [{ name: "Left side", x: 525, y: 418, w: 220, h: 130 }],
      },
      {
        key: "back",
        label: "Back",
        // The strip between the eyelets and the opening.
        areas: [{ name: "Above the strap", x: 390, y: 414, w: 220, h: 72 }],
      },
    ],
  },
  mug: {
    label: "Mug",
    tintable: true,
    sides: [
      {
        key: "wrap",
        label: "Print",
        areas: [{ name: "Front of mug", x: 220, y: 335, w: 330, h: 400 }],
      },
    ],
  },
  bottle: {
    label: "Bottle",
    tintable: true,
    sides: [
      {
        key: "wrap",
        label: "Print",
        areas: [{ name: "Front of bottle", x: 420, y: 375, w: 160, h: 390 }],
      },
    ],
  },
  pen: {
    label: "Pen",
    tintable: true,
    band: { y: 320, h: 360 },
    sides: [
      {
        key: "barrel",
        label: "Barrel",
        // A real barrel is this narrow: between the grip and the clip.
        areas: [{ name: "Barrel", x: 262, y: 475, w: 510, h: 50 }],
      },
    ],
  },
  tote: {
    label: "Bag",
    tintable: true,
    sides: [
      {
        key: "front",
        label: "Front",
        areas: [
          { name: "Centre", x: 330, y: 430, w: 340, h: 340 },
          { name: "Full front", x: 270, y: 380, w: 460, h: 470 },
        ],
      },
      {
        key: "back",
        label: "Back",
        areas: [{ name: "Centre", x: 330, y: 430, w: 340, h: 340 }],
      },
    ],
  },
  box: {
    label: "Box",
    // Board comes in kraft and white, and the lid is drawn in whichever is chosen.
    tintable: true,
    sides: [
      {
        key: "lid",
        label: "Lid",
        areas: [
          { name: "Centre of lid", x: 325, y: 325, w: 350, h: 350 },
          { name: "Full lid", x: 190, y: 190, w: 620, h: 620 },
        ],
      },
    ],
  },
  card: {
    label: "Card",
    tintable: false,
    sides: [
      {
        key: "front",
        label: "Front",
        areas: [{ name: "Full front", x: 110, y: 275, w: 780, h: 450 }],
      },
      {
        key: "back",
        label: "Back",
        areas: [{ name: "Full back", x: 110, y: 275, w: 780, h: 450 }],
      },
    ],
  },
  sheet: {
    label: "Sheet",
    tintable: false,
    sides: [
      {
        key: "front",
        label: "Front",
        areas: [{ name: "Full front", x: 220, y: 105, w: 560, h: 790 }],
      },
      {
        key: "back",
        label: "Back",
        areas: [{ name: "Full back", x: 220, y: 105, w: 560, h: 790 }],
      },
    ],
  },
  banner: {
    label: "Banner",
    tintable: false,
    sides: [
      {
        key: "front",
        label: "Print side",
        areas: [{ name: "Full banner", x: 80, y: 330, w: 840, h: 340 }],
      },
    ],
  },
  standee: {
    label: "Standee",
    tintable: false,
    sides: [
      {
        key: "front",
        label: "Print side",
        areas: [{ name: "Full standee", x: 345, y: 70, w: 310, h: 780 }],
      },
    ],
  },
  square: {
    label: "Square",
    tintable: false,
    sides: [
      { key: "front", label: "Print side", areas: [{ name: "Full print", ...FULL }] },
    ],
  },
  round: {
    label: "Round",
    tintable: false,
    sides: [
      {
        key: "front",
        label: "Print side",
        // The square that sits inside the circle the drawing shows.
        areas: [{ name: "Centre", x: 255, y: 255, w: 490, h: 490 }],
      },
    ],
  },
} as const satisfies Record<string, MockupDef>;

export type MockupKey = keyof typeof MOCKUPS;

export const MOCKUP_KEYS = Object.keys(MOCKUPS) as MockupKey[];

/** The mockup for a stored key, or null for none / a key that no longer exists. */
export function getMockup(
  key: string | null | undefined,
): (MockupDef & { key: MockupKey }) | null {
  if (!key || !Object.hasOwn(MOCKUPS, key)) return null;
  return { key: key as MockupKey, ...MOCKUPS[key as MockupKey] };
}

/** "Front" for ("tshirt", "front"); the key itself when either is unknown. */
export function sideLabel(mockup: string | null | undefined, side: string): string {
  return getMockup(mockup)?.sides.find((s) => s.key === side)?.label ?? side;
}

/**
 * Colour names a variant label may carry, and the ink the mockup is tinted
 * with. Matched as whole words, case-insensitively, longest name first, so
 * "Navy Blue" wins over "Blue".
 */
export const COLOR_HEX: Record<string, string> = {
  white: "#f4f4f0",
  black: "#141414",
  grey: "#8d8f94",
  gray: "#8d8f94",
  charcoal: "#3a3b40",
  navy: "#1c2a4a",
  "navy blue": "#1c2a4a",
  blue: "#1f5fbf",
  "royal blue": "#1f48c4",
  "sky blue": "#7ec8f2",
  red: "#c8202f",
  maroon: "#6d1a2a",
  green: "#1f7a4d",
  "bottle green": "#14503a",
  yellow: "#ffd400",
  orange: "#f47b20",
  pink: "#f29ac0",
  purple: "#6b3fa0",
  brown: "#6b4a2f",
  beige: "#e3d6bd",
  natural: "#e9dfc8",
  kraft: "#c49a6c",
  silver: "#c9ccd1",
};

/** The tint for a variant label such as "L / Navy Blue", or null when it names no colour. */
export function colorFromLabel(label: string | null | undefined): string | null {
  if (!label) return null;
  const text = label.toLowerCase();
  const names = Object.keys(COLOR_HEX).sort((a, b) => b.length - a.length);
  for (const name of names) {
    if (new RegExp(`(^|[^a-z])${name}([^a-z]|$)`).test(text)) return COLOR_HEX[name];
  }
  return null;
}
