// @ts-check
// The marks a photo is judged by, as keys for a thumb (the cull view, and the Library's own survey): five stars in a row,
// the one tapped and those before it lit, tapped again taken off; under them Reject on the left and Pick on the right,
// the two halves of the screen's foot cut on a slant, tapped again taken off. Nothing here knows which photo it is: `get` reads its marks, `set`
// puts one on.
import { h, icon } from './dom.js';
import { pencil } from './pencil.js';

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
      icon('star', 36),
      icon('star-fill', 36),
    );
  const flag = (/** @type {'pick' | 'reject'} */ f, /** @type {string} */ word) =>
    h(
      `button.lib-mark-flag.${f}`,
      { 'aria-label': word, onclick: () => o.set({ flag: o.get()?.flag === f ? 'none' : f }) },
      pencil(f === 'pick' ? 'tick' : 'stop'),
      h('span', { 'data-on': f === 'pick' ? 'Picked' : 'Rejected' }, h('span', null, word)),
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
    h('div.lib-mark-flags.cut', { role: 'group', 'aria-label': 'Flag' }, ...flags.map(([, b]) => b)),
  );
  const paint = () => {
    const p = o.get(),
      r = p?.rating || 0;
    stars.forEach((b, k) => {
      b.classList.toggle('on', k < r);
      b.setAttribute('aria-pressed', String(k + 1 === r));
    });
    for (const [f, b] of flags) b.setAttribute('aria-pressed', String(p?.flag === f));
  };
  return { el, paint }; // (the caller paints once its photo is known)
}
