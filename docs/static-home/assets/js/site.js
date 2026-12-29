/* Print Pixel: scroll-scrubbed hero video and the 3D scroll/pointer animation.
   Without this file (or with reduced motion) the page is a complete static page. */
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const root = document.documentElement;

  // Mobile menu: a native <dialog> brings focus trapping and Esc for free.
  const menu = $('#menu'), menuBtn = $('.menu-btn');
  if (menu && menuBtn && menu.showModal) {
    menuBtn.addEventListener('click', () => { menu.showModal(); menuBtn.setAttribute('aria-expanded', 'true'); });
    menu.addEventListener('close', () => menuBtn.setAttribute('aria-expanded', 'false'));
    menu.addEventListener('click', e => { if (e.target.closest('a, [data-close]')) menu.close(); });
  }

  if (!window.gsap || !window.ScrollTrigger) return;
  gsap.registerPlugin(ScrollTrigger);
  ScrollTrigger.config({ ignoreMobileResize: true });

  const clamp01 = gsap.utils.clamp(0, 1);
  const headerH = () => $('.site-header').offsetHeight;
  const pinStart = () => `top ${headerH()}px`;

  /* ---------- Hero: scroll position drives video.currentTime ---------- */
  function heroScrub(small, signal) {
    const hero = $('.hero'), video = $('.hero-video'), still = $('.hero-end');
    const pick = el => (small && el.dataset.srcSmall) || el.dataset.src;
    const state = { p: 0 };
    let dur = 0, stills = false, seekAt = 0, lag = 0, seeks = 0;

    const render = () => {
      hero.style.setProperty('--p', state.p.toFixed(4));
      const t = clamp01((state.p - 0.02) / 0.9);   // hold the first and last frame for a moment
      if (stills) { hero.style.setProperty('--end', (t * t * (3 - 2 * t)).toFixed(3)); return; }
      // one seek at a time: asking for a new frame while the decoder is busy is what makes scrubbing stutter
      if (dur && !video.seeking && Math.abs(video.currentTime - t * dur) > 0.02) {
        seekAt = performance.now();
        video.currentTime = t * dur;
      }
    };

    // Simplified version for devices that cannot scrub smoothly: cross-fade first frame to last frame.
    const useStills = () => {
      if (stills) return;
      stills = true;
      still.src = pick(still);
      hero.classList.remove('hero--video');
      hero.classList.add('hero--stills');
      video.removeAttribute('src');
      video.load();
      render();
    };

    gsap.to(state, {
      p: 1, ease: 'none', onUpdate: render,
      scrollTrigger: { trigger: hero, start: pinStart, end: 'bottom bottom', scrub: 0.6, invalidateOnRefresh: true }
    });

    if (navigator.connection && navigator.connection.saveData) { useStills(); return; }

    video.addEventListener('error', useStills, { signal });
    video.addEventListener('seeked', () => {
      seeks++;
      lag += (performance.now() - seekAt - lag) / Math.min(seeks, 8);
      if (seeks > 10 && lag > 250) useStills(); else render();
    }, { signal });
    video.addEventListener('loadedmetadata', () => {
      dur = video.duration - 0.045;   // stop just inside the last frame
      // iOS will not decode frames until the element has played once; play and pause while it is still hidden
      const played = video.play();
      if (played) played.then(() => video.pause(), () => {});
    }, { signal, once: true });
    video.addEventListener('loadeddata', () => { hero.classList.add('hero--video'); render(); }, { signal, once: true });

    // A blob keeps the whole clip in memory so every seek is instant. fetch() fails on file://, so fall back to the plain URL.
    const src = pick(video);
    fetch(src).then(r => { if (!r.ok) throw 0; return r.blob(); })
      .then(b => URL.createObjectURL(b), () => src)
      .then(url => { if (!signal.aborted) video.src = url; });
  }

  /* ---------- How ordering works: each step prints one plate onto the sheet ---------- */
  function processScene() {
    const section = $('.process'), press = $('.press'), rig = $('.rig'), turn = $('.turn'), sheet = $('.sheet');
    const plates = $$('.plate'), inks = $$('.sheet .ink'), steps = $$('.step');
    const em = () => parseFloat(getComputedStyle(press).fontSize);
    const setStep = n => steps.forEach((s, i) => s.classList.toggle('is-active', i === n));

    gsap.set(inks, { opacity: 0 });
    const tl = gsap.timeline({
      defaults: { ease: 'power2.inOut' },
      // on the timeline, not the trigger: the scrubbed playhead lags the scroll, and the step must match what the press shows
      onUpdate: () => setStep(Math.min(4, Math.floor(tl.time()))),
      scrollTrigger: { trigger: section, start: pinStart, end: 'bottom bottom', scrub: 0.6, invalidateOnRefresh: true }
    });
    plates.forEach((plate, i) => {
      tl.fromTo(plate, { z: () => (i + 1) * 4.2 * em() }, { z: () => 0.12 * em(), duration: 0.5 }, i + 0.08)
        .to(inks[i], { opacity: 1, duration: 0.14, ease: 'none' }, i + 0.5)
        .to(plate, { autoAlpha: 0, duration: 0.22, ease: 'none' }, i + 0.6);
    });
    // step five: the finished sheet turns to face you and is trimmed to its crop marks
    tl.to(rig, { rotationX: 0, scale: 1.1, y: () => -3.2 * em(), duration: 0.72 }, 4.08)
      .to(turn, { rotation: 0, duration: 0.72 }, 4.08)
      .fromTo(sheet, { clipPath: 'inset(0em)' }, { clipPath: 'inset(1.7em)', duration: 0.25 }, 4.62)
      .to({}, { duration: 0.4 });   // hold the finished print before the section lets go
    return () => { setStep(0); gsap.set(inks, { clearProps: 'all' }); };
  }

  /* ---------- Pointer tilt: models and sheets lean toward the cursor ---------- */
  function pointerTilt(signal) {
    const lean = (el, target, base, ax, ay) => {
      const q = { duration: 0.6, ease: 'power3.out' };
      const rx = gsap.quickTo(target, 'rotationX', q), ry = gsap.quickTo(target, 'rotationY', q);
      el.addEventListener('pointermove', e => {
        const r = el.getBoundingClientRect();
        rx(base - ((e.clientY - r.top) / r.height - 0.5) * ax);
        ry(((e.clientX - r.left) / r.width - 0.5) * ay);
      }, { signal });
      el.addEventListener('pointerleave', () => { rx(base); ry(0); }, { signal });
    };
    $$('[data-tilt]').forEach(el => {
      lean(el, $('.tilt', el), -20, 26, 44);
      if (el.matches('.cat-sheet')) { gsap.set(el, { transformPerspective: 900 }); lean(el, el, 0, 9, 9); }
    });
    $$('.chip').forEach(el => { gsap.set(el, { transformPerspective: 900 }); lean(el, el, 0, 12, 12); });
  }

  gsap.matchMedia().add({
    motion: '(prefers-reduced-motion: no-preference)',
    tall: '(min-height: 30.01rem)',
    small: '(max-width: 56.25rem)',
    fine: '(hover: hover) and (pointer: fine)'
  }, ctx => {
    const { motion, tall, small, fine } = ctx.conditions;
    if (!motion) return;
    root.classList.add('motion');
    const ac = new AbortController();
    let resetProcess;

    if (tall) heroScrub(small, ac.signal);

    // Headings: the colour plates slide back into register as the heading arrives.
    // The footer wordmark is the exception: it stays a touch out of register, as a signature.
    $$('.reg').forEach(h => {
      const mark = h.matches('.wordmark');
      gsap.fromTo(h, { '--sep': mark ? '0.055em' : '0.1em' }, {
        '--sep': mark ? '0.014em' : '0em', ease: 'none',
        scrollTrigger: { trigger: h, start: 'top 98%', end: mark ? 'bottom 98%' : 'top 60%', scrub: 0.5 }
      });
    });

    // Category sheets lift off the bed like sheets leaving a press, left to right.
    const cols = small ? 2 : 3;
    $$('.cat').forEach((cat, i) => gsap.fromTo($('.cat-flip', cat), { rotationX: 76, z: -120, opacity: 0.25 }, {
      rotationX: 0, z: 0, opacity: 1, ease: 'power1.out',
      scrollTrigger: { trigger: cat, start: 'top 98%', end: `top ${66 - (i % cols) * 9}%`, scrub: 0.6 }
    }));

    // Every model turns on its own axis as it travels up the screen.
    $$('.stage').forEach(stage => {
      gsap.set($('.tilt', stage), { rotationX: -20 });
      gsap.fromTo($('.yaw', stage), { rotationY: -66 }, {
        rotationY: 6, ease: 'none', scrollTrigger: { trigger: stage.closest('li'), start: 'top bottom', end: 'bottom top', scrub: 0.6 }
      });
    });

    if (tall) resetProcess = processScene();

    // Swatch chips are dealt from one stack (or flipped up one by one on narrow screens).
    const slots = $$('.chip-slot');
    if (small) {
      slots.forEach(slot => gsap.fromTo(slot, { rotationX: 62, z: -90, opacity: 0.25, transformOrigin: '50% 100%' }, {
        rotationX: 0, z: 0, opacity: 1, ease: 'power1.out', scrollTrigger: { trigger: slot.parentNode, start: () => `top+=${slot.offsetTop} 98%`, end: () => `top+=${slot.offsetTop} 62%`, scrub: 0.6 }
      }));
    } else {
      gsap.from(slots, {
        xPercent: i => (1.5 - i) * 104, yPercent: 26, z: i => -280 - i * 36, rotationY: 58, rotationZ: i => (i - 1.5) * -7,
        ease: 'power2.out', stagger: 0.12, scrollTrigger: { trigger: '.chips', start: 'top 92%', end: 'top 28%', scrub: 0.6 }
      });
    }

    // The quote sheet unfolds from its top edge.
    gsap.fromTo('.quote-sheet', { rotationX: -70, '--shade': 0.75 }, {
      rotationX: 0, '--shade': 0, ease: 'none', scrollTrigger: { trigger: '.quote', start: 'top 100%', end: 'top 42%', scrub: 0.6 }
    });

    if (fine) pointerTilt(ac.signal);
    else $$('.prod, .cat').forEach(el => ScrollTrigger.create({ trigger: el, start: 'top 58%', end: 'bottom 42%', toggleClass: 'is-live' }));

    // Web font and images settle the layout; measure again once they have.
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => ScrollTrigger.refresh());

    return () => {
      ac.abort();
      root.classList.remove('motion');
      $('.hero').classList.remove('hero--video', 'hero--stills');
      if (resetProcess) resetProcess();
    };
  });
})();
