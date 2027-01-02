// @ts-check
// The cull view's filmstrip: every photo of the run in one row under the big one, the one on screen ringed and kept in the
// middle, its flag and label on each; a tap goes to it, and a finger running the strip goes through them, the one in the
// middle on screen. Only the cells near the screen are in the page, however long the
// run (as the grid, grid.js), their pictures the grid's own tiles (thumbs.js).

import { h, icon } from './dom.js';
import { LABEL_INK } from './model.js';
import * as thumbs from './thumbs.js';

/** @typedef {import('../../app/store.js').Photo} Photo */
const CELL = 69,
  WIDE = 66,
  TALL = 44; // px: a cell, and the picture in it (library.css .lib-strip-cell)
/** @param {{ ids: string[], photo: (id: string) => Photo | undefined, go: (i: number, running?: boolean) => void }} o `running`: the strip is moving under the finger */
export function filmstrip(o) {
  const dpr = Math.min(3, devicePixelRatio || 1),
    px = Math.ceil((TALL * dpr) / 48) * 48, // (the grid's own sizes: what it has read already is used)
    live = /** @type {Map<number, HTMLElement>} */ (new Map());
  const space = h('div.lib-strip-space', { style: { width: `${o.ids.length * CELL}px` } });
  const el = h('div.lib-strip', { role: 'listbox', 'aria-label': 'Photos in this run' }, space);
  let at = -1,
    asked = 0,
    finger = false,
    running = false,
    rest = 0;
  const cell = (/** @type {number} */ k) => {
    const c = h('canvas.lib-strip-pic', { width: Math.round(WIDE * dpr), height: Math.round(TALL * dpr) }),
      id = o.ids[k],
      p = o.photo(id);
    const b = h(
      'button.lib-strip-cell',
      {
        role: 'option',
        tabindex: '-1',
        'aria-label': p?.name || id,
        style: { transform: `translateX(${k * CELL}px)` },
        onclick: () => {
          finger = running = false;
          o.go(k);
        },
      },
      c,
      h('span.lib-strip-flag'),
      h('i.lib-strip-label'),
    );
    if (p)
      thumbs.get(id, px, thumbs.verOf(p)).then((bm) => {
        if (bm) thumbs.paint(/** @type {HTMLCanvasElement} */ (c), bm);
      });
    return b;
  };
  const mark = (/** @type {number} */ k) => {
    const b = live.get(k),
      p = o.photo(o.ids[k]);
    if (!b || !p) return;
    const flag = /** @type {HTMLElement} */ (b.children[1]),
      label = /** @type {HTMLElement} */ (b.children[2]);
    b.setAttribute('aria-selected', String(k === at));
    b.classList.toggle('reject', p.flag === 'reject');
    flag.replaceChildren(...(p.flag === 'pick' ? [icon('pick', 14)] : p.flag === 'reject' ? [icon('reject', 14)] : []));
    label.style.background = p.label && p.label !== 'none' ? LABEL_INK[p.label] : 'transparent';
  };
  const draw = () => {
    asked = 0;
    const W = el.clientWidth || innerWidth,
      left = el.scrollLeft - W / 2,
      from = Math.max(0, Math.floor(left / CELL) - 2),
      to = Math.min(o.ids.length - 1, Math.ceil((left + W) / CELL) + 2);
    for (const [k, b] of live)
      if (k < from || k > to) {
        live.delete(k);
        b.remove();
      }
    for (let k = from; k <= to; k++)
      if (!live.has(k)) {
        const b = cell(k);
        live.set(k, b);
        space.append(b);
        mark(k);
      }
  };
  el.addEventListener(
    'scroll',
    () => {
      asked ||= requestAnimationFrame(draw);
      if (finger) running = true;
      if (!running) return;
      o.go(Math.max(0, Math.min(o.ids.length - 1, Math.round(el.scrollLeft / CELL))), true);
      clearTimeout(rest);
      rest = window.setTimeout(home, 140);
    },
    { passive: true },
  );
  // run by a finger, the strip says which photo it is at; once it stops, that one is brought to the middle
  const home = () => {
    if (!running || finger) return;
    running = false;
    el.scrollTo({ left: at * CELL, behavior: 'smooth' });
  };
  el.addEventListener('touchstart', () => (finger = true), { passive: true });
  for (const ev of ['touchend', 'touchcancel'])
    el.addEventListener(
      ev,
      () => {
        finger = false;
        clearTimeout(rest);
        rest = window.setTimeout(home, 140);
      },
      { passive: true },
    );
  return {
    el,
    mark,
    /** The photo on screen is the `k`th: ringed, and brought to the middle. @param {number} k */
    to(k) {
      const was = at,
        still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      at = k;
      if (!running) el.scrollTo({ left: k * CELL, behavior: was < 0 || still || Math.abs(k - was) > 12 ? 'instant' : 'smooth' });
      draw();
      mark(was);
      mark(k);
    },
    stop: () => {
      cancelAnimationFrame(asked);
      clearTimeout(rest);
    },
  };
}
