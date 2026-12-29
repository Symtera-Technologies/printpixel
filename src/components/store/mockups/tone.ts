/**
 * How a product's colour decides the rest of its drawing.
 *
 * Pure, with no imports: the SVG drawings, the CSS 3D models in the
 * customiser and the unit tests all ask the same questions of a tint.
 */

export const PAPER = "#f4f4f0";
export const CYAN = "#00aeef";

export type Tone = {
  /** The product's own colour: the tint, or paper. */
  fill: string;
  /** True for a colour dark enough that highlights show and shadows do not. */
  dark: boolean;
  /**
   * Rims and seams. Light on a dark product and dark on a light one, so a
   * black shirt still has an edge on the black storefront and a white one
   * still has an edge on a white packing slip.
   */
  line: string;
  /**
   * How artwork sits on the product. Ink on a pale surface lets the surface
   * show through, so white in the file is the stock itself -- white cotton,
   * kraft board (multiply). A dark or strongly coloured product is printed
   * over a white base, so the file shows as it is.
   */
  blend: "multiply" | "normal";
};

/** Perceived brightness of a #rrggbb colour, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}

/** The tone for a tint. Anything that is not #rrggbb is drawn as paper. */
export function toneOf(color: string | null | undefined): Tone {
  const fill = color && /^#[0-9a-f]{6}$/i.test(color) ? color : PAPER;
  const light = luminance(fill);
  const dark = light < 0.55;
  return {
    fill,
    dark,
    line: dark ? "rgba(255,255,255,.45)" : "rgba(0,0,0,.34)",
    blend: light > 0.6 ? "multiply" : "normal",
  };
}
