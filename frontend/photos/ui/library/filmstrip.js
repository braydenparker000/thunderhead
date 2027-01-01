// @ts-check
// The cull view's filmstrip: every photo of the run in one row under the big one, the one on screen ringed and kept in the
// middle, its flag and label on each; a tap goes to it. Only the cells near the screen are in the page, however long the
// run (as the grid, grid.js), their pictures the grid's own tiles (thumbs.js).

import { h, icon } from './dom.js';
import { LABEL_INK } from './model.js';
import * as thumbs from './thumbs.js';

/** @typedef {import('../../app/store.js').Photo} Photo */
const CELL = 60,
  PIC = 54; // px: a cell, and the picture in it
/** @param {{ ids: string[], photo: (id: string) => Photo | undefined, go: (i: number) => void }} o */
export function filmstrip(o) {
  const px = Math.round(PIC * Math.min(2, devicePixelRatio || 1)),
    live = /** @type {Map<number, HTMLElement>} */ (new Map());
  const space = h('div.lib-strip-space', { style: { width: `${o.ids.length * CELL}px` } });
  const el = h('div.lib-strip', { role: 'listbox', 'aria-label': 'Photos in this run' }, space);
  let at = -1,
    asked = 0;
  const cell = (/** @type {number} */ k) => {
    const c = h('canvas.lib-strip-pic', { width: px, height: px }),
      id = o.ids[k],
      p = o.photo(id);
    const b = h(
      'button.lib-strip-cell',
      {
        role: 'option',
        tabindex: '-1',
        'aria-label': p?.name || id,
        style: { transform: `translateX(${k * CELL}px)` },
        onclick: () => o.go(k),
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
    flag.replaceChildren(...(p.flag === 'pick' ? [icon('pick', 15)] : p.flag === 'reject' ? [icon('reject', 15)] : []));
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
      el.scrollTo({ left: k * CELL, behavior: was < 0 || still || Math.abs(k - was) > 12 ? 'instant' : 'smooth' });
      draw();
      mark(was);
      mark(k);
    },
    stop: () => cancelAnimationFrame(asked),
  };
}
