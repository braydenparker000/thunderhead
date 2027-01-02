// @ts-check
// One spring, for what moves by itself in the tools: a value gliding back to where it starts, a needle on its way to a value
// set elsewhere, the line under a word. Stepped six times a frame, so it is the same on every screen; with less motion
// asked for, it is there at once.
import { env } from './h.js';

/** @typedef {{ x: number, t: number, to: (v: number) => void, set: (v: number) => void, stop: () => void, live: () => boolean, k: number, c: number }} Spring */
/** @param {number} x @param {(x: number) => void} fn hears every step @param {{ k?: number, c?: number, end?: number, rest?: () => void }} [o] `k` its
 * stiffness, `c` its damping (left out: critical, it never passes its end), `end` how near counts as there, `rest` once it is there @returns {Spring} */
export function spring(x, fn, o = {}) {
  let v = 0, raf = 0, last = 0;
  const end = o.end ?? 0.001;
  const s = {
    x, t: x, k: o.k ?? 300, c: o.c ?? 2 * Math.sqrt(o.k ?? 300),
    to(/** @type {number} */ to) {
      s.t = to;
      if (env.reduced()) { s.set(to); o.rest?.(); return; }
      if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); }
    },
    set(/** @type {number} */ to) { s.stop(); s.x = s.t = to; fn(to); },
    stop() { cancelAnimationFrame(raf); raf = 0; v = 0; },
    live: () => !!raf,
  };
  function step(/** @type {number} */ now) {
    const dt = Math.min(0.04, Math.max(0.001, (now - last) / 1000)) / 6; last = now;
    for (let i = 0; i < 6; i++) { v += (-s.k * (s.x - s.t) - s.c * v) * dt; s.x += v * dt; }
    if (Math.abs(s.x - s.t) < end && Math.abs(v) < end * 20) { raf = 0; v = 0; s.x = s.t; fn(s.x); o.rest?.(); return; }
    raf = requestAnimationFrame(step);
    fn(s.x);
  }
  return s;
}
