// @ts-check
// Picking from the photo (docs/design/EDITOR-ARCHITECTURE.md §4.2: the curve's eyedropper, the colour editor's range
// picker, skin tone): the next tap on the photo is read as a colour of the developed picture there, instead of zooming or
// panning. A thin layer over the photo takes that one tap (the viewer's own gestures are untouched otherwise); Escape or
// the tool's key again puts it away. The colour is read from the fitted picture's pixels (deps.engine.pixels()), averaged
// over a 5 × 5 patch so a single noisy pixel does not decide it.
import { h, env } from '../controls/h.js';
import { engine, photo, viewer } from './deps.js';

let area = /** @type {HTMLElement | null} */ (null), layer = /** @type {HTMLElement | null} */ (null), cancel = () => {};
/** The editor screen tells where the photo is. @param {HTMLElement | null} el */
export const photoArea = (el) => { area = el; };
/** Where the photo is (an overlay over it: the colour range view). */
export const photoEl = () => area;
/** Whether a pick is armed. */
export const picking = () => !!layer;

/** The picture's colour at a place given as shares of the shown picture (0..1), the mean of what lies up to `r` pixels round it. @param {ImageData} im @param {number} u @param {number} v @param {number} [r] */
export function colourAt(im, u, v, r = 2) {
  const cx = Math.round(u * (im.width - 1)), cy = Math.round(v * (im.height - 1));
  let R = 0, G = 0, B = 0, n = 0;
  for (let y = Math.max(0, cy - r); y <= Math.min(im.height - 1, cy + r); y++) for (let x = Math.max(0, cx - r); x <= Math.min(im.width - 1, cx + r); x++) {
    const i = (y * im.width + x) * 4; R += im.data[i]; G += im.data[i + 1]; B += im.data[i + 2]; n++;
  }
  return n ? [R / n / 255, G / n / 255, B / n / 255] : [0, 0, 0];
}
/** What is on the screen (deps.engine.near): the part of the photo it is, in shares, and how far round a place its mean goes.
 * @typedef {{ im: ImageData, x: number, y: number, w: number, h: number, r: number }} Seen */
/** The colour at a place of the photo, from what is on the screen; null where that does not reach. @param {Seen | null} s @param {number} u @param {number} v */
export function seenAt(s, u, v) {
  const a = s ? (u - s.x) / s.w : -1, b = s ? (v - s.y) / s.h : -1;
  return s && a >= 0 && a <= 1 && b >= 0 && b <= 1 ? colourAt(s.im, a, b, s.r) : null;
}

/** Arms the picker: resolves with the colour (sRGB 0..1) and place (u, v) the finger lifted from, or null when put away. The finger
 * can slide: a ring shows the colour under it. Two fingers zoom the photo meanwhile.
 * @param {string} ask what the line over the photo says @param {{ place?: boolean }} [o] `place`: only where it was let go is wanted, so nothing waits for the picture's pixels @returns {Promise<null | { rgb: number[], u: number, v: number }>} */
export function pickFromPhoto(ask, { place = false } = {}) {
  cancel();
  const vw = viewer(), host = area;
  if (!host || !vw?.overlay) return Promise.resolve(null);
  const pid = photo()?.id || '';
  return new Promise((res) => {
    const hex = h('b'), ring = h('div', { class: 't2-eye', hidden: true }, h('i'), h('span', { class: 't2-eye-tag' }, h('em'), hex)), note = h('div', { class: 't2-eye-ask' }, ask);
    const l = h('div', { class: 't2-pick-layer', role: 'button', 'aria-label': ask, tabindex: '0' }, ring, note);
    const drop = vw.overlay('pick', l); layer = l; l.focus({ preventScroll: true });
    let im = /** @type {ImageData | null} */ (null);
    const pixels = (async () => { for (let i = 0; i < 20 && layer === l; i++) { const x = await engine.pixels(); if (x) { im = x; return x; } await new Promise((r) => setTimeout(r, 300)); } return null; })();   // (asked again while there are none yet: over a photo still being drawn a tap picked nothing)
    let seen = /** @type {Seen | null} */ (null); const look = () => engine.near().then((x) => { if (x) seen = x; }); void look();   // (till then the colours on the screen)
    const done = (/** @type {any} */ v) => { drop(); if (layer === l) layer = null; cancel = () => {}; document.removeEventListener('keydown', esc, true); res(v); };
    const esc = (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
    document.addEventListener('keydown', esc, true);
    cancel = () => done(null);
    /** @type {null | { id: number, r: DOMRect, u: number, v: number, in: boolean }} */
    let g = null;
    const show = (/** @type {PointerEvent} */ e) => {
      if (!g) return;
      const p = vw.toPicture(e.clientX, e.clientY), y = e.clientY - g.r.top;
      g.u = p.u; g.v = p.v; g.in = p.u >= 0 && p.u <= 1 && p.v >= 0 && p.v <= 1;
      ring.hidden = !g.in; if (!g.in) return;
      ring.style.transform = `translate(${(e.clientX - g.r.left).toFixed(1)}px, ${y.toFixed(1)}px)`; ring.classList.toggle('under', y < 74);
      const rgb = im ? colourAt(im, p.u, p.v) : seenAt(seen, p.u, p.v);
      if (!rgb) return;
      const c = rgb.map((v) => Math.round(v * 255));
      /** @type {HTMLElement} */ (ring.querySelector('em')).style.background = `rgb(${c.join(' ')})`; hex.textContent = c.join('  ');
    };
    l.addEventListener('pointerdown', (e) => { if (g) { g = null; ring.hidden = true; return; } if (e.pointerType === 'mouse' && e.button !== 0) return; g = { id: e.pointerId, r: l.getBoundingClientRect(), u: NaN, v: NaN, in: false }; note.hidden = true; show(e); if (!im) void look(); });
    l.addEventListener('pointermove', (e) => { if (g && e.pointerId === g.id) show(e); });
    l.addEventListener('pointercancel', () => { g = null; ring.hidden = true; });
    l.addEventListener('pointerup', async (e) => {
      if (!g || e.pointerId !== g.id) return;
      const q = g; g = null;
      if (!q.in) { ring.hidden = true; return; }
      env.tick('done');
      if (place) { done({ rgb: [0, 0, 0], u: q.u, v: q.v }); return; }
      const px = im || (seenAt(seen, q.u, q.v) ? null : await pixels), rgb = px ? colourAt(px, q.u, q.v) : seenAt(seen, q.u, q.v);
      if ((photo()?.id || '') !== pid) { done(null); return; }
      done(rgb ? { rgb, u: q.u, v: q.v } : null);
    });
  });
}
/** Puts an armed picker away. */
export const stopPicking = () => cancel();
