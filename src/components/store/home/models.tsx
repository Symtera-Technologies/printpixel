import type { ReactNode } from "react";
import { vars } from "@/components/store/shell/nav";

/*
 * The CSS 3D models on the home page: planes and cuboids, styled in home.css
 * (`.m-pizza`, `.m-mug` ...) on the kit in brand.css. No images and no WebGL,
 * so they cost a few hundred bytes of markup each and scale with font-size.
 *
 * All of it is decoration. The stage is aria-hidden and the link around each
 * model carries the name in text.
 */

/** A cuboid: six faces sized by --w, --h and --d. `front` goes on the face toward the viewer. */
function Cub({
  className,
  size,
  front,
}: {
  className: string;
  size?: [w: string, h: string, d: string];
  front?: ReactNode;
}) {
  return (
    <span
      className={`cub ${className}`}
      style={
        size
          ? vars({ "--w": size[0], "--h": size[1], "--d": size[2] })
          : undefined
      }
    >
      <i className="f">{front}</i>
      <i className="b" />
      <i className="l" />
      <i className="r" />
      <i className="t" />
      <i className="u" />
    </span>
  );
}

const floor = <span className="floor" />;

/** The mug's wall is eighteen strips; the print is three inks, each three strips wide, twice round. */
const MUG_INKS = ["--c", "--m", "--y", "--c", "--m", "--y"].flatMap((ink) => [
  ink,
  ink,
  ink,
]);

const MODELS = {
  pizza: (
    <span className="m3d m-pizza">
      {floor}
      <Cub className="base" size={["9.6em", "1.4em", "9.6em"]} />
      <i className="pie" />
      <span className="g3 lid">
        <i className="lid-in" />
        <i className="lid-top" />
        <i className="lid-flap" />
      </span>
    </span>
  ),
  brochure: (
    <span className="m3d m-brochure">
      {floor}
      <i className="pn pn-1" />
      <i className="pn pn-2" />
      <i className="pn pn-3" />
    </span>
  ),
  standee: (
    <span className="m3d m-standee">
      {floor}
      <Cub className="foot" size={["6.4em", ".45em", "2.2em"]} />
      <i className="pole" />
      <i className="panel" />
      <i className="rail" />
    </span>
  ),
  hoodie: (
    <span className="m3d m-hoodie">
      {floor}
      <i className="ply ply-b" />
      <i className="ply ply-m" />
      <i className="ply ply-f">
        <b className="hood" />
        <b className="cord cord-l" />
        <b className="cord cord-r" />
        <b className="mark" />
        <b className="pocket" />
      </i>
    </span>
  ),
  tote: (
    <span className="m3d m-tote">
      {floor}
      <i className="hd hd-b" />
      <Cub
        className="bag"
        size={["7.4em", "8em", "1.3em"]}
        front={
          <>
            <b className="dot dot-c" />
            <b className="dot dot-m" />
            <b className="dot dot-y" />
          </>
        }
      />
      <i className="hd hd-f" />
    </span>
  ),
  pixels: (
    <span className="m3d m-pixels">
      {floor}
      <Cub className="px px-c" />
      <Cub className="px px-m" />
      <Cub className="px px-y" />
      <Cub className="px px-k" />
    </span>
  ),
  cards: (
    <span className="m3d m-cards">
      {floor}
      <Cub className="deck" size={["9em", "1.5em", "5.6em"]} />
      <i className="card card-a" />
      <i className="card card-b" />
    </span>
  ),
  stickers: (
    <span className="m3d m-stickers">
      {floor}
      <span className="g3 sheet">
        <i className="st st-1" />
        <i className="st st-2" />
        <i className="st st-3" />
        <i className="st st-4" />
        <i className="st st-5" />
      </span>
    </span>
  ),
  foodbox: (
    <span className="m3d m-foodbox">
      {floor}
      <Cub className="body" size={["6.4em", "5em", "5em"]} />
      <i className="flap flap-l" />
      <i className="flap flap-r" />
    </span>
  ),
  tee: (
    <span className="m3d m-tee">
      {floor}
      <i className="ply ply-b" />
      <i className="ply ply-m" />
      <i className="ply ply-f">
        <b className="print" />
      </i>
    </span>
  ),
  mug: (
    <span className="m3d m-mug">
      <span className="g3 spin">
        {floor}
        {MUG_INKS.map((ink, i) => (
          <i
            key={i}
            className="s"
            style={vars({ "--i": i, "--tint": `var(${ink})` })}
          />
        ))}
        <i className="top" />
        <i className="handle" />
      </span>
    </span>
  ),
  flyers: (
    <span className="m3d m-flyers">
      {floor}
      <i className="fl fl-1" />
      <i className="fl fl-2" />
      <i className="fl fl-3" />
    </span>
  ),
  banner: (
    <span className="m3d m-banner">
      {floor}
      <i className="post post-l" />
      <i className="post post-r" />
      {Array.from({ length: 8 }, (_, i) => (
        <i key={i} className="bs" style={vars({ "--i": i })}>
          <b />
        </i>
      ))}
    </span>
  ),
  calendar: (
    <span className="m3d m-calendar">
      {floor}
      <i className="base" />
      <i className="back" />
      <i className="page page-2" />
      <i className="page page-1" />
    </span>
  ),
} as const;

export type ModelName = keyof typeof MODELS;

/** A model on its stage: `.tilt` leans it toward the pointer, `.yaw` turns it with scroll. */
export function Model({ name }: { name: ModelName }) {
  return (
    <span className="stage" aria-hidden="true">
      <span className="tilt">
        <span className="yaw">{MODELS[name]}</span>
      </span>
    </span>
  );
}
