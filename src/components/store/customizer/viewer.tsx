"use client";

import { useEffect, useRef, type PointerEvent } from "react";
import {
  MockupView,
  type MockupGuide,
  type MockupPrint,
} from "@/components/store/mockup-view";
import { getMockup } from "@/lib/mockups";

/**
 * The product, in the hand.
 *
 * CSS 3D only. A product with a front and a back is its two pictures back to
 * back, and flips. Any other is one picture that
 * leans: the side being worked on, with a button for each when there are
 * several (a cap is photographed from the front, the side and the back).
 * Dragging turns it, the pointer makes it lean, and every side is also a
 * button underneath.
 *
 * Angles are written straight to CSS variables on the stage rather than kept
 * in React state: a drag is sixty writes a second, and none of them changes
 * what is rendered.
 *
 * Rendered on the server like any client component, so with scripting off
 * this is the front of the product, standing still.
 */

const TURN =
  "absolute inset-0 transform-3d transition-transform duration-700 ease-[cubic-bezier(.2,.7,.2,1)] group-data-[grab]/stage:transition-none motion-reduce:transition-none";
const CONTROL = "btn btn--ghost btn--sm";

export function Viewer({
  mockup,
  side,
  onSide,
  color,
  prints,
  guides,
  label,
}: {
  mockup: string;
  /** The side the form is working on; the face turned to the shopper. */
  side: string;
  onSide: (side: string) => void;
  color: string | null;
  prints: MockupPrint[];
  guides: MockupGuide[];
  /** "Custom T-shirt, Navy": the picture's accessible name. */
  label: string;
}) {
  const def = getMockup(mockup);
  const sides = def?.sides ?? [];
  const band = def?.band;
  const flips = sides.length === 2;
  const backKey = flips ? sides[1].key : null;
  // A flip carries both faces; anything else shows the side being worked on.
  const faces = flips
    ? sides
    : [sides.find((face) => face.key === side) ?? sides[0]].filter(Boolean);

  const stage = useRef<HTMLDivElement>(null);
  const yaw = useRef(0);
  const grab = useRef<{ x: number; yaw: number } | null>(null);

  const turnTo = (degrees: number) => {
    yaw.current = degrees;
    stage.current?.style.setProperty("--yaw", `${degrees}deg`);
  };

  // The side chosen in the form is the face shown. Whole turns already made
  // by dragging are kept, so it goes the short way round rather than unwinding.
  useEffect(() => {
    if (backKey === null) return;
    const want = side === backKey ? 180 : 0;
    turnTo(want + Math.round((yaw.current - want) / 360) * 360);
  }, [side, backKey]);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.dataset.grab = "";
    grab.current = { x: event.clientX, yaw: yaw.current };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const el = event.currentTarget;
    if (grab.current) {
      const next = grab.current.yaw + (event.clientX - grab.current.x) * 0.5;
      // A single picture has nothing behind it to turn to.
      turnTo(flips ? next : Math.max(-50, Math.min(next, 50)));
      return;
    }
    // Leaning is decoration, so it is the part reduced motion switches off.
    if (
      event.pointerType !== "mouse" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    const box = el.getBoundingClientRect();
    el.style.setProperty("--lean-y", `${((event.clientX - box.left) / box.width - 0.5) * 18}deg`);
    el.style.setProperty("--lean-x", `${(0.5 - (event.clientY - box.top) / box.height) * 12}deg`);
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (!grab.current) return;
    grab.current = null;
    delete event.currentTarget.dataset.grab;
    if (!flips) return turnTo(0);
    // Let go mid-turn and it settles on whichever face is nearer.
    const halves = Math.round(yaw.current / 180);
    turnTo(halves * 180);
    onSide(sides[Math.abs(halves) % 2].key);
  }

  function onPointerLeave(event: PointerEvent<HTMLDivElement>) {
    event.currentTarget.style.setProperty("--lean-x", "0deg");
    event.currentTarget.style.setProperty("--lean-y", "0deg");
  }

  return (
    <div>
      <div className="crop m-4 text-ink">
        <div
          ref={stage}
          // A square is kept small enough to stay on screen; a band is short, so it takes the full width.
          className={`group/stage relative mx-auto w-full cursor-grab touch-pan-y select-none [container-type:inline-size] data-[grab]:cursor-grabbing ${band ? "" : "aspect-square max-w-[36svh] lg:max-w-[calc(100svh-21rem)]"}`}
          style={band ? { aspectRatio: `1000 / ${band.h}` } : undefined}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={onPointerLeave}
        >
          <div className="absolute inset-0 text-[length:1cqw]" style={{ perspective: "160em" }}>
            <div
              className="absolute inset-0 transform-3d transition-transform duration-300 ease-out motion-reduce:transition-none"
              style={{ transform: "rotateX(var(--lean-x, 0deg)) rotateY(var(--lean-y, 0deg))" }}
            >
              <div className={TURN} style={{ transform: "rotateY(var(--yaw, 0deg))" }}>
                {faces.map((face, index) => (
                  <div
                    key={face.key}
                    className="absolute inset-0 backface-hidden"
                    style={{ transform: `rotateY(${index * 180}deg)` }}
                  >
                    <MockupView
                      mockup={mockup}
                      side={face.key}
                      color={color}
                      prints={prints}
                      guides={guides}
                      band={band}
                      className="size-full"
                      // Only the face in view is announced.
                      title={face.key === side || !flips ? `${label}, ${face.label}` : undefined}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Outside the stage: the stage captures the pointer for dragging, and
          a captured pointer never reaches a button inside it. */}
      <div className="js-only flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4">
        {sides.length > 1 ? (
          <div role="group" aria-label="Side shown" className="flex gap-2">
            {sides.map((face) => (
              <button
                key={face.key}
                type="button"
                aria-pressed={face.key === side}
                onClick={() => onSide(face.key)}
                className={`${CONTROL} aria-pressed:bg-paper aria-pressed:text-black`}
              >
                {face.label}
              </button>
            ))}
          </div>
        ) : (
          <span />
        )}
        <p className="text-sm text-ink-soft">
          {flips ? "Drag to turn it" : sides.length > 1 ? "Drag to tilt it" : faces[0]?.label}
        </p>
      </div>
    </div>
  );
}
