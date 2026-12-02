// @ts-check
// The Retouch tab's spots (engine/heal.js `Spot`, in mask units): the list, its changes (one step each, a drag one
// step), and the overlay on the photo. A tap on an empty place makes a spot of the chosen tool (Heal, Clone, Remove)
// with its source picked by the engine nearby; the solid circle is the spot, the dashed one its source, joined by a
// line; either is dragged to move it, a tap on one chooses it. Two fingers zoom instead (the tap waits for the lift).
import * as deps from './deps.js';
import { tell, listen } from './store.js';
import { view } from './view.js';
import { overlay, handle, line } from './overlay.js';

/** @typedef {import('./engine.js').Spot} Spot */
export const MOST = 32;
let sel = -1;
export const chosen = () => (sel >= 0 && sel < list().length ? sel : -1);
/** @param {number} i */
export const choose = (i) => { sel = i; tell(); };
/** The photo's spots. @returns {Spot[]} */
export function list() { const d = deps.doc(); return d ? d.open.current().edit.retouch : deps.engine.spots(); }
/** The whole list written, one step (`g`: a drag's gesture). @param {Spot[]} s @param {string} label @param {string} [g] */
export function put(s, label, g = '') {
  const d = deps.doc();
  if (d) d.open.set('retouch', s.slice(0, MOST), { label, ...(g ? { gesture: g } : {}) });
  else deps.engine.putSpots(s, g, label);
}
/** A new spot at shown (u, v), sized `px` screen pixels across. @param {number} u @param {number} v @param {number} px */
export function add(u, v, px) {
  const s = list(); if (s.length >= MOST) return -1;
  const t = deps.viewer.transform(), [x, y] = deps.engine.toMask(u, v), e = deps.engine.toMask(u + px / 2 / t.width, v), r = Math.hypot(e[0] - x, e[1] - y), R = view.retouch;
  const [sx, sy] = deps.engine.healSource({ x, y, r }, R.tool === 'Remove');
  const spot = /** @type {Spot} */ ({ x: +x.toFixed(5), y: +y.toFixed(5), r: +r.toFixed(5), sx: +sx.toFixed(5), sy: +sy.toFixed(5), tool: R.tool, feather: R.feather / 100, opacity: R.opacity / 100 });
  put([...s, spot], `${R.tool} spot`);
  sel = s.length; tell();
  return sel;
}
/** @param {number} i @param {Partial<Spot>} p @param {string} label @param {string} [g] */
export const patch = (i, p, label, g = '') => { const s = list(); if (s[i]) put(s.map((x, k) => (k === i ? { ...x, ...p } : x)), label, g); };
/** @param {number} i */
export const remove = (i) => { const s = list(); if (!s[i]) return; put(s.filter((_, k) => k !== i), 'Spot removed'); sel = Math.min(sel, list().length - 1); tell(); };
export const clear = () => { if (list().length) { put([], 'Spots cleared'); sel = -1; tell(); } };

let o = /** @type {ReturnType<typeof overlay> | null} */ (null), off = () => {}, g = /** @type {any} */ (null);
export function mount() {
  if (o) return;
  o = overlay('retouch', { draw, down, move, up, label: 'Photo: tap a spot to retouch it, drag a circle to move it' });
  off = listen(() => o?.redraw());
  deps.viewer.filter(view.retouch.dust ? 'grayscale(1) contrast(4) brightness(1.15)' : '');
}
export function unmount() { off(); o?.remove(); o = null; deps.viewer.filter(''); }
/** @param {any} o */
function draw(o) {
  o.clear();
  deps.viewer.filter(view.retouch.dust ? 'grayscale(1) contrast(4) brightness(1.15)' : '');
  if (!view.retouch.rings) return;
  list().forEach((s, i) => {
    const c = o.at(s.x, s.y), e = o.at(s.x + s.r, s.y), q = o.at(s.sx, s.sy), r = Math.max(4, Math.hypot(e[0] - c[0], e[1] - c[1])), on = i === chosen();
    const d = Math.hypot(q[0] - c[0], q[1] - c[1]);
    if (d > 2 * r) { const k = r / d; line(o, [c[0] + (q[0] - c[0]) * k, c[1] + (q[1] - c[1]) * k], [q[0] - (q[0] - c[0]) * k, q[1] - (q[1] - c[1]) * k], `join${on ? ' on' : ''}`); }
    for (const [p, cls, kind] of /** @type {[number[], string, string][]} */ ([[c, 'spot', `t${i}`], [q, 'source', `s${i}`]])) {
      o.add('circle', { cx: p[0], cy: p[1], r, class: `ly-spot-under ${cls}` });
      o.add('circle', { cx: p[0], cy: p[1], r, class: `ly-spot ${cls}${on ? ' on' : ''}` });
      const hnd = handle(o, p[0], p[1], kind, 'spot-hit'); hnd.setAttribute('data-r', String(r));
    }
  });
}
/** Which circle a pointer is on: [index, 't' | 's'] or null (the nearest whose disc holds it). @param {any} o @param {PointerEvent} e */
function onCircle(o, e) {
  const [ox, oy] = o.origin(); let best = /** @type {[number, string] | null} */ (null), d0 = Infinity;
  for (const el of o.svg.querySelectorAll('[data-handle]')) {
    const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(el.getAttribute('transform') || ''), k = el.getAttribute('data-handle') || '', r = Number(el.getAttribute('data-r')) || 10;
    if (!m) continue;
    const d = Math.hypot(e.clientX - ox - Number(m[1]), e.clientY - oy - Number(m[2]));
    if (d < Math.max(r, 18) && d < d0) { d0 = d; best = [Number(k.slice(1)), k[0]]; }
  }
  return best;
}
/** @param {PointerEvent} e @param {any} o */
function down(e, o) { o.el.setPointerCapture?.(e.pointerId); g = { x: e.clientX, y: e.clientY, p: o.where(e), on: view.retouch.rings ? onCircle(o, e) : null, began: false, key: `spot:${Date.now()}` }; }
/** @param {PointerEvent} e @param {any} o */
function move(e, o) {
  if (!g) return;
  if (!g.began && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 6) return;
  g.began = true;
  if (!g.on) return;
  const [i, part] = g.on, s = list()[i], q = o.where(e).q; if (!s) return;
  if (part === 's') patch(i, { sx: +q[0].toFixed(5), sy: +q[1].toFixed(5) }, 'Spot source moved', g.key);
  else patch(i, { x: +q[0].toFixed(5), y: +q[1].toFixed(5) }, 'Spot moved', g.key);
  if (chosen() !== i) choose(i);
}
/** @param {PointerEvent} e */
function up(e) {
  const was = g; g = null;
  if (!was || e.type !== 'pointerup' || was.began || deps.engine.pinching()) return;
  if (was.on) { choose(was.on[0]); return; }
  add(was.p.u, was.p.v, view.retouch.size);
}
