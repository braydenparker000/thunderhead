// @ts-check
// Picking from the photo (docs/design/EDITOR-ARCHITECTURE.md §4.2: the curve's eyedropper, the colour editor's range
// picker, skin tone): the next tap on the photo is read as a colour of the developed picture there, instead of zooming or
// panning. A thin layer over the photo takes that one tap (the viewer's own gestures are untouched otherwise); Escape or
// the tool's key again puts it away. The colour is read from the fitted picture's pixels (deps.engine.pixels()), averaged
// over a 5 × 5 patch so a single noisy pixel does not decide it.
import { h } from '../controls/h.js';
import { engine, photo, say, viewer } from './deps.js';

let area = /** @type {HTMLElement | null} */ (null), layer = /** @type {HTMLElement | null} */ (null), cancel = () => {};
/** The editor screen tells where the photo is. @param {HTMLElement | null} el */
export const photoArea = (el) => { area = el; };
/** Where the photo is (an overlay over it: the colour range view). */
export const photoEl = () => area;
/** Whether a pick is armed. */
export const picking = () => !!layer;

/** The picture's colour at a place given as shares of the shown picture (0..1). @param {ImageData} im @param {number} u @param {number} v */
export function colourAt(im, u, v) {
  const cx = Math.round(u * (im.width - 1)), cy = Math.round(v * (im.height - 1));
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = Math.max(0, cy - 2); y <= Math.min(im.height - 1, cy + 2); y++) for (let x = Math.max(0, cx - 2); x <= Math.min(im.width - 1, cx + 2); x++) {
    const i = (y * im.width + x) * 4; r += im.data[i]; g += im.data[i + 1]; b += im.data[i + 2]; n++;
  }
  return n ? [r / n / 255, g / n / 255, b / n / 255] : [0, 0, 0];
}

/** Arms the picker: resolves with the colour (sRGB 0..1) and place (u, v) tapped, or null when put away.
 * @param {string} ask what the line over the photo says @returns {Promise<null | { rgb: number[], u: number, v: number }>} */
export function pickFromPhoto(ask) {
  cancel();
  if (!area) return Promise.resolve(null);
  const host = area, pid = photo()?.id || '';
  return new Promise((res) => {
    const l = h('div', { class: 't2-pick-layer', role: 'button', 'aria-label': ask, tabindex: '0' });
    host.append(l); layer = l; say(ask); l.focus({ preventScroll: true });
    const done = (/** @type {any} */ v) => { l.remove(); if (layer === l) layer = null; cancel = () => {}; document.removeEventListener('keydown', esc, true); res(v); };
    const esc = (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
    document.addEventListener('keydown', esc, true);
    cancel = () => done(null);
    l.addEventListener('click', async (e) => {
      const vw = viewer();
      let u = NaN, v = NaN;
      if (vw && typeof vw.toPicture === 'function') {
        const pt = vw.toPicture(e.clientX, e.clientY);
        u = pt.u; v = pt.v;
      } else {
        const pic = /** @type {HTMLElement | null} */ (host.querySelector('canvas, img'));
        const r = (pic || host).getBoundingClientRect();
        u = (e.clientX - r.left) / r.width; v = (e.clientY - r.top) / r.height;
      }
      if (!Number.isFinite(u) || !Number.isFinite(v) || u < 0 || u > 1 || v < 0 || v > 1) return;
      const im = await engine.pixels();
      if ((photo()?.id || '') !== pid) { done(null); return; }
      done(im ? { rgb: colourAt(im, u, v), u, v } : null);
    });
  });
}
/** Puts an armed picker away. */
export const stopPicking = () => cancel();
