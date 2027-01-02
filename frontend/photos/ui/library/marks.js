// @ts-check
// The marks a photo is judged by, as keys for a thumb (the cull view, and the Library's own survey): five stars in a row,
// the one tapped and those before it lit, tapped again taken off, a finger drawn along them lighting as many as it passes; under them Reject on the left and Pick on the right,
// each as wide as it can be, tapped again taken off. Nothing here knows which photo it is: `get` reads its marks, `set`
// puts one on.
import { h, icon } from './dom.js';

/** @typedef {import('../../app/store.js').Photo} Photo */
/** @param {{ get: () => Photo | undefined, set: (patch: Partial<Photo>) => void }} o */
export function markKeys(o) {
  const star = (/** @type {number} */ n) =>
    h(
      'button.lib-mark-star',
      {
        'aria-label': `${n} star${n > 1 ? 's' : ''}`,
        onclick: () => o.set({ rating: (o.get()?.rating || 0) === n ? 0 : n }),
      },
      icon('star', 26),
      icon('star-fill', 26),
    );
  const flag = (/** @type {'pick' | 'reject'} */ f, /** @type {string} */ word) =>
    h(
      `button.lib-mark-flag.${f}`,
      { onclick: () => o.set({ flag: o.get()?.flag === f ? 'none' : f }) },
      icon(f === 'pick' ? 'pick' : 'reject', 20),
      h('span', null, word),
    );
  const stars = [1, 2, 3, 4, 5].map(star);
  const flags = /** @type {const} */ ([
    ['reject', flag('reject', 'Reject')],
    ['pick', flag('pick', 'Pick')],
  ]);
  const el = h(
    'div.lib-marks',
    null,
    h('div.lib-mark-stars', { role: 'group', 'aria-label': 'Rating' }, ...stars),
    h('div.lib-mark-flags', { role: 'group', 'aria-label': 'Flag' }, ...flags.map(([, b]) => b)),
  );
  const light = (/** @type {number} */ r) => stars.forEach((b, k) => b.classList.toggle('on', k < r));
  const paint = () => {
    const p = o.get(),
      r = p?.rating || 0;
    light(r);
    stars.forEach((b, k) => b.setAttribute('aria-pressed', String(k + 1 === r)));
    for (const [f, b] of flags) b.setAttribute('aria-pressed', String(p?.flag === f));
  };
  // a finger drawn along the stars lights them as it goes; those lit when it lifts are the rating
  const row = /** @type {HTMLElement} */ (el.firstChild);
  let g = /** @type {null | { id: number, x: number, k: number }} */ (null),
    drawn = false;
  const under = (/** @type {number} */ x) => stars.reduce((n, b, k) => (x > b.getBoundingClientRect().left + 8 ? k + 1 : n), 0);
  row.addEventListener('pointerdown', (e) => {
    drawn = false;
    g = { id: e.pointerId, x: e.clientX, k: -1 };
  });
  row.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id || (g.k < 0 && Math.abs(e.clientX - g.x) < 14)) return;
    if (g.k < 0) row.setPointerCapture(e.pointerId);
    const k = under(e.clientX);
    if (k !== g.k) light((g.k = k));
  });
  for (const ev of ['pointerup', 'pointercancel'])
    row.addEventListener(ev, (e) => {
      const was = g;
      if (!was || /** @type {PointerEvent} */ (e).pointerId !== was.id) return;
      g = null;
      if (was.k < 0) return;
      drawn = true;
      if (ev === 'pointerup' && was.k !== (o.get()?.rating || 0)) o.set({ rating: was.k });
      else paint();
    });
  row.addEventListener(
    'click',
    (e) => {
      if (!drawn) return;
      drawn = false;
      e.stopPropagation();
    },
    true,
  );
  return { el, paint }; // (the caller paints once its photo is known)
}
