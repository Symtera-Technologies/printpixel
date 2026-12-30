"use client";

import { useEffect, useRef, type ReactNode } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

/**
 * The home page's wrapper, and everything on it that moves: the scroll-scrubbed
 * hero video, the press scene, the models that turn with scroll and lean
 * toward the pointer.
 *
 * A port of docs/static-home/assets/js/site.js. The sections themselves are
 * rendered on the server and passed in as children; this only animates what is
 * already there. Without it, or with reduced motion, `.motion` is never set on
 * the wrapper and the page is a complete static page (see home.css).
 *
 * Everything is created inside one gsap.matchMedia(), so leaving the page, or
 * a change in any of the four conditions, reverts every tween and
 * ScrollTrigger and the returned cleanup undoes the rest.
 */
export function HomeMotion({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const home = root.current;
    if (!home) return;

    gsap.registerPlugin(ScrollTrigger);
    // A phone's address bar sliding away is not a resize worth re-measuring.
    ScrollTrigger.config({ ignoreMobileResize: true });

    const $ = <T extends HTMLElement = HTMLElement>(
      selector: string,
      within: ParentNode = home,
    ) => within.querySelector<T>(selector)!;
    const $$ = (selector: string, within: ParentNode = home) =>
      Array.from(within.querySelectorAll<HTMLElement>(selector));

    const clamp01 = gsap.utils.clamp(0, 1);
    // The pinned scenes stick under the header, so they start where it ends.
    const header = document.querySelector<HTMLElement>(".site-header");
    const pinStart = () => `top ${header?.offsetHeight ?? 0}px`;

    /* ---------- Hero: scroll position drives video.currentTime ---------- */
    function heroScrub(small: boolean, signal: AbortSignal) {
      const hero = $(".hero");
      const video = $<HTMLVideoElement>(".hero-video");
      const still = $<HTMLImageElement>(".hero-end");
      const pick = (el: HTMLElement) =>
        (small && el.dataset.srcSmall) || el.dataset.src!;
      const state = { p: 0 };
      let dur = 0;
      let stills = false;
      let seekAt = 0;
      let lag = 0;
      let seeks = 0;

      const render = () => {
        hero.style.setProperty("--p", state.p.toFixed(4));
        // hold the first and last frame for a moment
        const t = clamp01((state.p - 0.02) / 0.9);
        // the two stills stand in for the clip: until it has arrived, and
        // for good on a device that cannot scrub it
        if (!dur || stills)
          hero.style.setProperty("--end", (t * t * (3 - 2 * t)).toFixed(3));
        if (stills) return;
        // one seek at a time: asking for a new frame while the decoder is
        // busy is what makes scrubbing stutter
        if (
          dur &&
          !video.seeking &&
          Math.abs(video.currentTime - t * dur) > 0.02
        ) {
          seekAt = performance.now();
          video.currentTime = t * dur;
        }
      };

      // Lets go of the clip: the decoder, and the copy held in memory.
      const unload = () => {
        if (video.src.startsWith("blob:")) URL.revokeObjectURL(video.src);
        video.removeAttribute("src");
        video.load();
      };

      // Simplified version for devices that cannot scrub smoothly:
      // cross-fade first frame to last frame.
      const showStills = () => {
        if (stills) return;
        stills = true;
        hero.classList.replace("hero--video", "hero--stills");
        unload();
        render();
      };

      gsap.to(state, {
        p: 1,
        ease: "none",
        onUpdate: render,
        scrollTrigger: {
          trigger: hero,
          start: pinStart,
          end: "bottom bottom",
          scrub: 0.6,
          invalidateOnRefresh: true,
        },
      });

      // The clip is the heavy part of the page. On a slow line the hero would
      // sit still until all of it is here, so the stills answer the scroll
      // first and the clip takes over when it can.
      still.src = pick(still);
      hero.classList.add("hero--stills");

      const connection = (
        navigator as Navigator & { connection?: { saveData?: boolean } }
      ).connection;
      if (connection?.saveData) {
        showStills();
        return;
      }

      signal.addEventListener("abort", unload);
      video.addEventListener("error", showStills, { signal });
      video.addEventListener(
        "seeked",
        () => {
          seeks++;
          // capped: one stalled seek (the tab was in the background) is not
          // a slow device
          const took = Math.min(performance.now() - seekAt, 500);
          lag += (took - lag) / Math.min(seeks, 8);
          if (seeks > 10 && lag > 250) showStills();
          else render();
        },
        { signal },
      );
      video.addEventListener(
        "loadedmetadata",
        () => {
          dur = video.duration - 0.045; // stop just inside the last frame
          // iOS will not decode frames until the element has played once;
          // play and pause while it is still hidden
          video.play().then(
            () => video.pause(),
            () => {},
          );
        },
        { signal, once: true },
      );
      video.addEventListener(
        "loadeddata",
        () => {
          hero.classList.replace("hero--stills", "hero--video");
          render();
        },
        { signal, once: true },
      );

      // A blob keeps the whole clip in memory so every seek is instant. If
      // the download fails, the plain URL still lets the browser stream it.
      const src = pick(video);
      fetch(src, { signal })
        .then((response) => {
          if (!response.ok) throw new Error(String(response.status));
          return response.blob();
        })
        .then(
          (blob) => URL.createObjectURL(blob),
          () => src,
        )
        .then((url) => {
          if (!signal.aborted && !stills) video.src = url;
          else if (url !== src) URL.revokeObjectURL(url);
        });
    }

    /* ---------- How ordering works: each step prints one plate onto the sheet ---------- */
    function processScene() {
      const press = $(".press");
      // `.press .sheet`, not `.sheet`: the sticker model has a sheet too.
      const sheet = $(".press .sheet");
      const plates = $$(".plate");
      const inks = $$(".press .sheet .ink");
      const steps = $$(".step");
      const em = () => parseFloat(getComputedStyle(press).fontSize);
      const setStep = (n: number) =>
        steps.forEach((step, i) => step.classList.toggle("is-active", i === n));

      gsap.set(inks, { opacity: 0 });
      const tl = gsap.timeline({
        defaults: { ease: "power2.inOut" },
        // on the timeline, not the trigger: the scrubbed playhead lags the
        // scroll, and the step must match what the press shows
        onUpdate: () => setStep(Math.min(4, Math.floor(tl.time()))),
        scrollTrigger: {
          trigger: $(".process"),
          start: pinStart,
          end: "bottom bottom",
          scrub: 0.6,
          invalidateOnRefresh: true,
        },
      });
      plates.forEach((plate, i) => {
        tl.fromTo(
          plate,
          { z: () => (i + 1) * 4.2 * em() },
          { z: () => 0.12 * em(), duration: 0.5 },
          i + 0.08,
        )
          .to(inks[i], { opacity: 1, duration: 0.14, ease: "none" }, i + 0.5)
          .to(plate, { autoAlpha: 0, duration: 0.22, ease: "none" }, i + 0.6);
      });
      // step five: the finished sheet turns to face you and is trimmed to its crop marks
      tl.to(
        $(".rig"),
        { rotationX: 0, scale: 1.1, y: () => -3.2 * em(), duration: 0.72 },
        4.08,
      )
        .to($(".turn"), { rotation: 0, duration: 0.72 }, 4.08)
        .fromTo(
          sheet,
          { clipPath: "inset(0em)" },
          { clipPath: "inset(1.7em)", duration: 0.25 },
          4.62,
        )
        .to({}, { duration: 0.4 }); // hold the finished print before the section lets go

      return () => {
        setStep(0);
        gsap.set(inks, { clearProps: "all" });
      };
    }

    /* ---------- Pointer tilt: models and sheets lean toward the cursor ---------- */
    function pointerTilt(signal: AbortSignal) {
      const lean = (
        el: HTMLElement,
        target: HTMLElement,
        base: number,
        ax: number,
        ay: number,
      ) => {
        const config = { duration: 0.6, ease: "power3.out" };
        const rx = gsap.quickTo(target, "rotationX", config);
        const ry = gsap.quickTo(target, "rotationY", config);
        el.addEventListener(
          "pointermove",
          (event) => {
            const box = el.getBoundingClientRect();
            rx(base - ((event.clientY - box.top) / box.height - 0.5) * ax);
            ry(((event.clientX - box.left) / box.width - 0.5) * ay);
          },
          { signal },
        );
        el.addEventListener(
          "pointerleave",
          () => {
            rx(base);
            ry(0);
          },
          { signal },
        );
      };
      for (const el of $$("[data-tilt]")) {
        lean(el, $(".tilt", el), -20, 26, 44);
        if (el.matches(".cat-sheet")) {
          gsap.set(el, { transformPerspective: 900 });
          lean(el, el, 0, 9, 9);
        }
      }
      for (const el of $$(".chip")) {
        gsap.set(el, { transformPerspective: 900 });
        lean(el, el, 0, 12, 12);
      }
    }

    // The scope makes selector strings below mean "inside the home page".
    const media = gsap.matchMedia(home);
    media.add(
      {
        motion: "(prefers-reduced-motion: no-preference)",
        tall: "(min-height: 30.01rem)",
        small: "(max-width: 56.25rem)",
        fine: "(hover: hover) and (pointer: fine)",
      },
      (context) => {
        const { motion, tall, small, fine } = context.conditions as Record<
          string,
          boolean
        >;
        if (!motion) return;
        home.classList.add("motion");
        const abort = new AbortController();
        let resetProcess: (() => void) | undefined;

        if (tall) heroScrub(small, abort.signal);

        // Category sheets lift off the bed like sheets leaving a press, left to right.
        const cols = small ? 2 : 3;
        $$(".cat").forEach((cat, i) =>
          gsap.fromTo(
            $(".cat-flip", cat),
            { rotationX: 76, z: -120, opacity: 0.25 },
            {
              rotationX: 0,
              z: 0,
              opacity: 1,
              ease: "power1.out",
              scrollTrigger: {
                trigger: cat,
                start: "top 98%",
                end: `top ${66 - (i % cols) * 9}%`,
                scrub: 0.6,
              },
            },
          ),
        );

        // Every model turns on its own axis as it travels up the screen.
        for (const stage of $$(".stage")) {
          gsap.set($(".tilt", stage), { rotationX: -20 });
          gsap.fromTo(
            $(".yaw", stage),
            { rotationY: -66 },
            {
              rotationY: 6,
              ease: "none",
              scrollTrigger: {
                trigger: stage.closest("li"),
                start: "top bottom",
                end: "bottom top",
                scrub: 0.6,
              },
            },
          );
        }

        if (tall) resetProcess = processScene();

        // Swatch chips are dealt from one stack (or flipped up one by one on narrow screens).
        const slots = $$(".chip-slot");
        if (small) {
          for (const slot of slots) {
            gsap.fromTo(
              slot,
              { rotationX: 62, z: -90, opacity: 0.25, transformOrigin: "50% 100%" },
              {
                rotationX: 0,
                z: 0,
                opacity: 1,
                ease: "power1.out",
                scrollTrigger: {
                  trigger: slot.parentNode as Element,
                  start: () => `top+=${slot.offsetTop} 98%`,
                  end: () => `top+=${slot.offsetTop} 62%`,
                  scrub: 0.6,
                },
              },
            );
          }
        } else {
          gsap.from(slots, {
            xPercent: (i) => (1.5 - i) * 104,
            yPercent: 26,
            z: (i) => -280 - i * 36,
            rotationY: 58,
            rotationZ: (i) => (i - 1.5) * -7,
            ease: "power2.out",
            stagger: 0.12,
            scrollTrigger: {
              trigger: ".chips",
              start: "top 92%",
              end: "top 28%",
              scrub: 0.6,
            },
          });
        }

        // The quote sheet unfolds from its top edge.
        gsap.fromTo(
          ".quote-sheet",
          { rotationX: -70, "--shade": 0.75 },
          {
            rotationX: 0,
            "--shade": 0,
            ease: "none",
            scrollTrigger: {
              trigger: ".quote",
              start: "top 100%",
              end: "top 42%",
              scrub: 0.6,
            },
          },
        );

        if (fine) pointerTilt(abort.signal);
        else {
          // No pointer to answer: each model does its turn as it crosses mid-screen.
          for (const el of $$(".prod, .cat")) {
            ScrollTrigger.create({
              trigger: el,
              start: "top 58%",
              end: "bottom 42%",
              toggleClass: "is-live",
            });
          }
        }

        // The web font settles the layout; measure again once it has.
        document.fonts?.ready.then(() => {
          if (!abort.signal.aborted) ScrollTrigger.refresh();
        });

        return () => {
          abort.abort();
          home.classList.remove("motion");
          $(".hero").classList.remove("hero--video", "hero--stills");
          resetProcess?.();
        };
      },
    );

    return () => media.revert();
  }, []);

  return (
    <div className="home" ref={root}>
      {children}
    </div>
  );
}
