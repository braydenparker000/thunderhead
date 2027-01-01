// @ts-check
// The red grease pencil a contact sheet is marked up with: a tick for a pick, a cross for a reject, a ring round the
// frame on screen (docs/design/EDITOR.md "The darkroom and the lens"). The marks are pictures of wax on paper
// (pencil.webp, drawn by scripts/photos-pencil/render.py; library.css holds where each is in it), each there more than
// once: which one a photo gets hangs on its id, so a photo keeps its mark and no row of them looks printed. `draw` has
// the hand put it on now, a stroke at a time (at once with less motion).
import { h } from './dom.js';

const MANY = /** @type {Record<string, number>} */ ({ tick: 3, cross: 2, ring: 2, stop: 1 });
/** @param {'tick' | 'cross' | 'ring' | 'stop'} kind `stop`: a stouter cross, for a key @param {string} [of] whose it is @param {boolean} [draw] @returns {HTMLElement} */
export function pencil(kind, of = '', draw = false) {
  let n = 0;
  for (let i = 0; i < of.length; i++) n = (n * 31 + of.charCodeAt(i)) >>> 0;
  return h(`span.pen.pen-${kind}.v${n % MANY[kind]}${draw ? '.draw' : ''}`, { 'aria-hidden': 'true' });
}
