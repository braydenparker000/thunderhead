// @ts-check
// The Retouch tab's spots (engine/heal.js `Spot`, in mask units): the list, its changes (one step each, a drag one
// step), and the overlay on the photo. A tap on an empty place makes a spot of the chosen tool (Heal, Clone, Remove)
// with its source picked by the engine nearby; a drag across an empty place paints a stroke instead (a spot with a
// `path`: engine/heal.js lays it as discs sharing one source, a scratch or a wire healed whole). The solid circle (or
// band) is the spot, the dashed one its source, joined by a line; either is dragged to move it, a tap on one chooses
// it. Two fingers zoom instead (the tap waits for the lift). Visualize spots (`dust`): the photo's fine detail alone,
// white where it stands out from its surroundings by more than the threshold (a high-pass, as an SVG filter on the
// photo's element: the view only, never the edit), so specks and dust show as white dots on black. Remove fills what
// is brushed (or lassoed, `view.retouch.lasso`) by LaMa (`fillIn`), kept as the spot's patch (engine/patch.js).
import * as deps from './deps.js';
import { tell, listen } from './store.js';
import { view } from './view.js';
import { overlay, handle, line } from './overlay.js';
import { heal } from './engine.js';
import { toast } from './dom.js';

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
  if (d) d.open.set('retouch', s.slice(0, MOST), { label, gesture: g || deps.act() });
  else deps.engine.putSpots(s, g, label);
}
/** A new spot at shown (u, v), sized `px` screen pixels across. @param {number} u @param {number} v @param {number} px */
export function add(u, v, px, path = /** @type {number[] | null} */ (null)) {
  const s = list(); if (s.length >= MOST) return -1;
  const [x, y] = deps.engine.toMask(u, v), r = radius(u, v, px), R = view.retouch;
  const p = path && path.length >= 4 ? { path: path.map((k) => +k.toFixed(5)) } : {};
  const [sx, sy] = deps.engine.healSource({ x, y, r, ...p }, R.tool === 'Remove');
  const spot = /** @type {Spot} */ ({ x: +x.toFixed(5), y: +y.toFixed(5), r: +r.toFixed(5), sx: +sx.toFixed(5), sy: +sy.toFixed(5), tool: R.tool, feather: R.feather / 100, opacity: R.opacity / 100, ...p });
  if (R.tool === 'Remove') { void fillIn(spot); return s.length; }
  put([...s, spot], p.path ? `${R.tool} stroke` : `${R.tool} spot`);
  sel = s.length; tell();
  return sel;
}
let filling = 0;
/** Remove, content-aware: the region filled by the inpainter (deps.js `removeFill`: LaMa, asked to download in place
 * the first time) and kept as the spot's patch; where it cannot be (no LaMa here, or it failed), the spot is healed from
 * the source the engine chose, as before, and says so. @param {Spot} spot */
async function fillIn(spot) {
  const mine = ++filling, pid = deps.engine.id(), lasso = /** @type {any} */ (spot).lasso;
  toast('Removing…', undefined, 60_000);
  let patch = null, why = '';
  try { patch = await deps.removeFill({ x: spot.x, y: spot.y, r: spot.r, path: spot.path, lasso }); } catch (e) { console.warn('remove', e); why = /** @type {any} */ (e)?.name === 'TimeoutError' ? 'Remove took too long and was stopped: healed from nearby instead. Try a smaller area, or again.' : 'Remove failed: healed from nearby instead.'; }
  document.querySelector('.ly-toast')?.remove();
  if (mine !== filling || deps.engine.id() !== pid) return;
  const s = list(); if (s.length >= MOST) return;
  const { lasso: _, ...plain } = /** @type {any} */ (spot);
  const out = patch ? { ...plain, patch: lasso ? { ...patch, lasso } : patch } : plain;
  put([...s, out], patch ? (lasso ? 'Remove (lasso)' : 'Remove') : 'Remove spot');
  if (!patch) toast(why || 'Healed from nearby: content-aware Remove needs LaMa (Settings › Storage)');
  sel = s.length; tell();
}
/** A lassoed region (mask units, a closed outline) removed. @param {number[]} pts */
function lassoed(pts) {
  const xs = pts.filter((_, i) => i % 2 === 0), ys = pts.filter((_, i) => i % 2 === 1), cx = xs.reduce((a, b) => a + b, 0) / xs.length, cy = ys.reduce((a, b) => a + b, 0) / ys.length;
  const r = Math.max(...xs.map((x, i) => Math.hypot(x - cx, ys[i] - cy)));
  const R = view.retouch, spot = /** @type {any} */ ({ x: +cx.toFixed(5), y: +cy.toFixed(5), r: +r.toFixed(5), sx: +cx.toFixed(5), sy: +cy.toFixed(5), tool: 'Remove', feather: R.feather / 100, opacity: R.opacity / 100, lasso: pts.map((k) => +k.toFixed(5)) });
  void fillIn(spot);
}
/** A spot's radius in mask units for `px` screen pixels across at shown (u, v). @param {number} u @param {number} v @param {number} px */
function radius(u, v, px) { const t = deps.viewer.transform(), [x, y] = deps.engine.toMask(u, v), e = deps.engine.toMask(u + px / 2 / t.width, v); return Math.hypot(e[0] - x, e[1] - y); }
/** How many of the passes' places the spots take (a stroke takes one a disc: engine/heal.js `placesOf`). */
export const places = () => heal.placesOf(list());
/** The SVG filter Visualize spots lays on the photo: luminance less its blur (a high-pass about mid-grey, four times
 * over), then white wherever that strays from grey by more than `level` (0..100: 0 shows the faintest detail). */
export function dustFilter(level = 30) {
  const id = 'ly-dust', t = 0.02 + (Math.max(0, Math.min(100, level)) / 100) * 0.3, n = 64;
  const table = Array.from({ length: n + 1 }, (_, k) => (k / n < 0.5 - t ? 1 : 0)).join(' ');
  let svg = /** @type {SVGSVGElement | null} */ (/** @type {unknown} */ (document.getElementById(`${id}-svg`)));
  if (!svg) { svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.id = `${id}-svg`; svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('style', 'position:absolute;width:0;height:0'); document.body.append(svg); }
  if (svg.dataset.t !== String(t)) {
    svg.dataset.t = String(t);
    // (opaque throughout: the arithmetic composite works on premultiplied colour and adds its constant to alpha too, so
    // the blur is inverted instead, 4·l + 4·(1 − b) − 3.5 = ½ + 4·(l − b), alpha 4.5 clamped to 1)
    svg.innerHTML = `<filter id="${id}" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0.3 0.59 0.11 0 0 0.3 0.59 0.11 0 0 0.3 0.59 0.11 0 0 0 0 0 0 1" result="l"/>`
      + `<feGaussianBlur in="l" stdDeviation="2" edgeMode="duplicate"/><feColorMatrix type="matrix" values="-1 0 0 0 1 0 -1 0 0 1 0 0 -1 0 1 0 0 0 0 1" result="b"/>`
      + `<feComposite in="l" in2="b" operator="arithmetic" k1="0" k2="4" k3="4" k4="-3.5" result="d"/>`
      + `<feComponentTransfer in="d"><feFuncR type="discrete" tableValues="${table}"/><feFuncG type="discrete" tableValues="${table}"/><feFuncB type="discrete" tableValues="${table}"/></feComponentTransfer></filter>`;
  }
  return `url(#${id})`;
}
const look = () => deps.viewer.filter(view.retouch.dust ? dustFilter(view.retouch.level ?? 30) : '');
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
  look();
}
export function unmount() { off(); o?.remove(); o = null; deps.viewer.filter(''); }
/** @param {any} o */
function draw(o) {
  o.clear();
  look();
  if (g?.path) { const pts = []; for (let k = 0; k < g.path.length; k += 2) pts.push(o.at(g.path[k], g.path[k + 1]).map((/** @type {number} */ v) => v.toFixed(1)).join(',')); o.add('polyline', view.retouch.tool === 'Remove' && view.retouch.lasso ? { points: [...pts, pts[0]].join(' '), class: 'ly-lasso-live' } : { points: pts.join(' '), class: 'ly-stroke-live', 'stroke-width': g.w }); }
  if (!view.retouch.rings) return;
  list().forEach((s, i) => {
    const c = o.at(s.x, s.y), e = o.at(s.x + s.r, s.y), q = o.at(s.sx, s.sy), r = Math.max(4, Math.hypot(e[0] - c[0], e[1] - c[1])), on = i === chosen();
    const d = Math.hypot(q[0] - c[0], q[1] - c[1]);
    if (s.path && s.path.length >= 4) for (const [dx, dy, cls] of /** @type {[number, number, string][]} */ ([[0, 0, 'spot'], ...(on ? [[s.sx - s.x, s.sy - s.y, 'source']] : [])])) {
      const pts = []; for (let k = 0; k < s.path.length; k += 2) pts.push(o.at(s.path[k] + dx, s.path[k + 1] + dy).map((/** @type {number} */ v) => v.toFixed(1)).join(','));
      o.add('polyline', { points: pts.join(' '), class: `ly-stroke ${cls}${on ? ' on' : ''}`, 'stroke-width': 2 * r });
    }
    if (on && d > 2 * r && !(/** @type {any} */ (s).patch)) { const k = r / d; line(o, [c[0] + (q[0] - c[0]) * k, c[1] + (q[1] - c[1]) * k], [q[0] - (q[0] - c[0]) * k, q[1] - (q[1] - c[1]) * k], `join${on ? ' on' : ''}`); }
    const fill = /** @type {any} */ (s).patch;   // Remove's fill: no source; a lasso drawn as its outline
    if (fill?.lasso) { const pts = []; for (let k = 0; k < fill.lasso.length; k += 2) pts.push(o.at(fill.lasso[k], fill.lasso[k + 1]).map((/** @type {number} */ v) => v.toFixed(1)).join(',')); o.add('polygon', { points: pts.join(' '), class: `ly-lasso${on ? ' on' : ''}` }); }
    for (const [p, cls, kind] of /** @type {[number[], string, string][]} */ (fill || !on ? [[c, 'spot', `t${i}`]] : [[c, 'spot', `t${i}`], [q, 'source', `s${i}`]])) {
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
  if (!g.on) {   // a stroke across an empty place: its points in mask units, a quarter of the brush apart
    if (list().length >= MOST) return;
    const w = o.where(e), q = w.q;
    if (!g.path) { g.r = radius(g.p.u, g.p.v, view.retouch.size); g.w = view.retouch.size; g.path = [g.p.q[0], g.p.q[1]]; }
    const n = g.path.length; if (Math.hypot(q[0] - g.path[n - 2], q[1] - g.path[n - 1]) >= g.r / 4) { g.path.push(q[0], q[1]); o.redraw(); }
    return;
  }
  const [i, part] = g.on, s = list()[i], q = o.where(e).q; if (!s) return;
  if (part === 's') patch(i, { sx: +q[0].toFixed(5), sy: +q[1].toFixed(5) }, 'Spot source moved', g.key);
  else {   // a stroke moves whole, its source with it
    const dx = q[0] - s.x, dy = q[1] - s.y, mv = (/** @type {number} */ v) => +v.toFixed(5);
    patch(i, { x: mv(q[0]), y: mv(q[1]), ...(s.path ? { path: s.path.map((v, k) => mv(v + (k % 2 ? dy : dx))), sx: mv(s.sx + dx), sy: mv(s.sy + dy) } : {}) }, 'Spot moved', g.key);
  }
  if (chosen() !== i) choose(i);
}
/** @param {PointerEvent} e */
function up(e) {
  const was = g; g = null;
  if (was?.path) {
    o?.redraw();
    if (e.type !== 'pointerup' || deps.engine.pinching()) return;
    if (view.retouch.tool === 'Remove' && view.retouch.lasso) { if (was.path.length >= 6) lassoed(was.path); return; }
    if (was.path.length >= 4) add(was.p.u, was.p.v, view.retouch.size, was.path);
    return;
  }
  if (was?.began && e.type === 'pointercancel') { const d = deps.doc(); if (d?.open.drop) d.open.drop(was.key); return; }   // (a second finger came down: it was the start of a zoom)
  if (!was || e.type !== 'pointerup' || was.began || deps.engine.pinching()) return;
  if (was.on) { choose(was.on[0]); return; }
  add(was.p.u, was.p.v, view.retouch.size);
}
