// @ts-check
// The cull view's filmstrip: every photo of the run in one row under the big one, a 3:2 frame each with its number, the
// one on screen ringed in red pencil and kept in the middle, the picks ticked and the rejects crossed out; a tap goes to it. Only the cells near the screen are in the page, however long the
// run (as the grid, grid.js), their pictures the grid's own tiles (thumbs.js).

import { h } from './dom.js';
import { LABEL_INK } from './model.js';
import { pencil } from './pencil.js';
import * as thumbs from './thumbs.js';

/** @typedef {import('../../app/store.js').Photo} Photo */
const CELL = 79,
  PIC = 72; // px: a cell, and the picture in it (72 x 48)
/** @param {{ ids: string[], photo: (id: string) => Photo | undefined, go: (i: number) => void }} o */
export function filmstrip(o) {
  const px = Math.round(PIC * Math.min(2, devicePixelRatio || 1)),
    high = Math.round((px * 2) / 3),
    live = /** @type {Map<number, HTMLElement>} */ (new Map());
  const space = h('div.lib-strip-space', { style: { width: `${o.ids.length * CELL}px` } });
  const el = h('div.lib-strip', { role: 'listbox', 'aria-label': 'Photos in this run' }, space);
  let at = -1,
    asked = 0;
  const cell = (/** @type {number} */ k) => {
    const c = h('canvas.lib-strip-pic', { width: px, height: high }),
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
      h('span.lib-strip-n', null, String(k + 1)),
    );
    if (p)
      thumbs.get(id, high, thumbs.verOf(p)).then((bm) => {
        if (bm) thumbs.paint(/** @type {HTMLCanvasElement} */ (c), bm);
      });
    return b;
  };
  /** The `k`th cell's marks; `drawn`: put on now, so the pencil is seen to draw them. */
  const mark = (/** @type {number} */ k, drawn = false) => {
    const b = live.get(k),
      p = o.photo(o.ids[k]);
    if (!b || !p) return;
    const flag = /** @type {HTMLElement} */ (b.children[1]),
      label = /** @type {HTMLElement} */ (b.children[2]);
    const on = k === at,
      ring = b.querySelector('.pen-ring');
    b.setAttribute('aria-selected', String(on));
    b.classList.toggle('reject', p.flag === 'reject');
    if (on && !ring) b.append(pencil('ring', p.id, true));
    else if (!on) ring?.remove();
    if (flag.dataset.flag !== p.flag) {
      flag.dataset.flag = p.flag;
      flag.replaceChildren(
        ...(p.flag === 'pick'
          ? [pencil('tick', p.id, drawn)]
          : p.flag === 'reject'
            ? [pencil('cross', p.id, drawn)]
            : []),
      );
    }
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
