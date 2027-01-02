// @ts-check
// What a tab lays over the photo, through the viewer (deps.js `viewer.overlay`): one element over the photo's window, an
// SVG for lines and handles and a canvas for a mask shown in greys or by its edges, both drawn in client pixels from the
// viewer's transform, so a handle keeps its size and a line its weight at any zoom. The places drawn are the edit's own
// (mask units), taken to the screen through the engine (deps.js `engine.toShown`), so the photo's crop, turn and zoom
// never move them. One finger is the tool's; two are the viewer's (zoom.js), and a tool's touch waits for the finger to
// move or lift before it acts, so the start of a pinch never paints, picks or places.
import * as deps from './deps.js';
import { h, s } from './dom.js';
import { clientToShown, shownToClient } from './coords.js';
import { view } from './view.js';

/** An overlay over the photo. `draw()` is called whenever the photo moves under it or the tab asks.
 * @param {string} name @param {{ draw: (o: Overlay) => void, down?: (e: PointerEvent, o: Overlay) => void, move?: (e: PointerEvent, o: Overlay) => void, up?: (e: PointerEvent, o: Overlay) => void, hover?: (e: PointerEvent, o: Overlay) => void, label?: string }} fns */
export function overlay(name, fns) {
  const svg = /** @type {SVGSVGElement} */ (/** @type {unknown} */ (s('svg', { class: 'ly-svg', 'aria-hidden': 'true' })));
  const canvas = h('canvas', { class: 'ly-maskcanvas', 'aria-hidden': 'true' });
  const el = h('div', { class: 'ly-touch', role: 'application', 'aria-label': fns.label || 'Photo' }, canvas, svg);
  const remove = deps.viewer.overlay(name, el);
  /** @typedef {typeof o} Overlay */
  const o = {
    el, svg, canvas,
    /** The photo's rectangle on the page now. */
    rect: () => deps.viewer.transform(),
    /** The overlay's own origin on the page (its SVG draws from there). */
    origin: () => { const r = el.getBoundingClientRect(); return [r.left, r.top]; },
    /** Mask units → a point of the SVG. @param {number} x @param {number} y @returns {[number, number]} */
    at: (x, y) => { const [u, v] = deps.engine.toShown(x, y), [cx, cy] = shownToClient(o.rect(), u, v), [ox, oy] = o.origin(); return [cx - ox, cy - oy]; },
    /** A pointer's place: shown (u, v) and mask units. @param {{ clientX: number, clientY: number }} e */
    where: (e) => { const [u, v] = clientToShown(o.rect(), e.clientX, e.clientY), q = deps.engine.toMask(u, v); return { u, v, q }; },
    /** Clears the SVG. */ clear: () => svg.replaceChildren(),
    /** Adds an SVG element. @param {string} tag @param {Record<string, any>} a */ add: (tag, a) => { const e = s(tag, a); svg.append(e); return e; },
    redraw: () => { fns.draw(o); sized(o); },
    remove: () => { stop(); remove(); },
  };
  let id = -1;
  el.addEventListener('pointerdown', (e) => { if (id >= 0 && e.pointerId !== id) { fns.up?.(/** @type {any} */ ({ ...e, type: 'pointercancel', pointerId: id, clientX: e.clientX, clientY: e.clientY }), o); id = -1; return; } id = e.pointerId; fns.down?.(e, o); });
  el.addEventListener('pointermove', (e) => { if (e.pointerId === id) { if (deps.engine.pinching()) { fns.up?.(/** @type {any} */ ({ type: 'pointercancel', pointerId: id, clientX: e.clientX, clientY: e.clientY }), o); id = -1; return; } fns.move?.(e, o); } else if (id < 0) fns.hover?.(e, o); });
  const end = (/** @type {PointerEvent} */ e) => { if (e.pointerId !== id) return; id = -1; fns.up?.(e, o); };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('pointerleave', (e) => { if (id < 0) fns.hover?.(/** @type {any} */ ({ clientX: NaN, clientY: NaN, pointerType: e.pointerType }), o); });
  const stop = deps.viewer.on(() => o.redraw());
  requestAnimationFrame(() => o.redraw());
  return o;
}

/** The brush being sized, in the middle of what is seen of the photo. @param {any} o */
function sized(o) {
  const z = view.sizing; if (!z) return;
  const r = o.el.getBoundingClientRect(), p = o.rect(), x = (Math.max(r.left, p.left) + Math.min(r.right, p.left + p.width)) / 2 - r.left, y = (Math.max(r.top, p.top) + Math.min(r.bottom, p.top + p.height)) / 2 - r.top;
  o.add('circle', { cx: x, cy: y, r: z.px / 2, class: 'ly-brush' });
  if (z.hard > 0.02 && z.hard < 0.98) o.add('circle', { cx: x, cy: y, r: (z.px / 2) * z.hard, class: 'ly-brush inner' });
}
/** A draggable handle: a ring with a dark edge, big enough for a finger (its hit circle is 22 px). @param {any} o @param {number} x @param {number} y @param {string} kind @param {string} [cls] */
export function handle(o, x, y, kind, cls = '') {
  const g = o.add('g', { class: `ly-handle ${cls}`, 'data-handle': kind, transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})` });
  g.append(s('circle', { r: 22, class: 'ly-hit' }), s('circle', { r: 6, class: 'ly-knob' }));
  return g;
}
/** A line through two SVG points, drawn twice (a dark one under a light one) so it reads on any photo. @param {any} o @param {number[]} a @param {number[]} b @param {string} [cls] */
export function line(o, a, b, cls = '') {
  o.add('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: `ly-line-under ${cls}` });
  return o.add('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: `ly-line ${cls}` });
}
/** A closed path through SVG points. @param {any} o @param {number[][]} pts @param {string} [cls] */
export function ring(o, pts, cls = '') {
  const d = `M${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L')}Z`;
  o.add('path', { d, class: `ly-line-under ${cls}` });
  return o.add('path', { d, class: `ly-line ${cls}` });
}
/** Which handle a pointer is on (the nearest within its 22 px), or ''. @param {any} o @param {PointerEvent} e */
export function hit(o, e) {
  const [ox, oy] = o.origin(); let best = '', d0 = 26;
  for (const g of /** @type {SVGGElement[]} */ ([...o.svg.querySelectorAll('[data-handle]')])) {
    const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(g.getAttribute('transform') || ''); if (!m) continue;
    const d = Math.hypot(e.clientX - ox - Number(m[1]), e.clientY - oy - Number(m[2]));
    if (d < d0) { d0 = d; best = /** @type {string} */ (g.getAttribute('data-handle')); }
  }
  return best;
}
