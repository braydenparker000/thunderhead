// @ts-check
// The Layers tab on the photo: the chosen layer's mask shown (the engine's red, or greys or edges drawn here) and its
// handles. A brush paints with one finger (a stroke is one step of the history; erase rubs out); a linear gradient has
// its three lines (full effect, middle, none), the middle's pin moves it and the knob at its end turns it, the outer
// lines set its feather; a radial one has its rim (the four handles size it along each axis), its feather ring inside
// and its centre pin; a range mask picks the tone under a tap. Two fingers always zoom and move the photo instead.
import * as deps from './deps.js';
import * as store from './store.js';
import { maskShown, view } from './view.js';
import { overlay, handle, line, ring, hit } from './overlay.js';
import { paint } from './maskview.js';

/** @typedef {import('./model.js').MaskItem} MaskItem @typedef {ReturnType<typeof overlay>} O */
let o = /** @type {O | null} */ (null), off = () => {}, g = /** @type {any} */ (null), cursor = /** @type {number[] | null} */ (null), dabs = 0;

/** Puts the tab's overlay on the photo. */
export function mount() {
  if (o) return;
  o = overlay('layers', { draw, down, move, up, hover, label: 'Photo: one finger works the chosen layer’s mask, two zoom' });
  off = store.listen(() => o?.redraw());
}
export function unmount() { off(); o?.remove(); o = null; deps.engine.showMask(-1); void import('./pick.js').then((p) => p.stop()); }   // (an object being picked, too)

const unit = (/** @type {number[]} */ v) => { const n = Math.hypot(v[0], v[1]) || 1; return [v[0] / n, v[1] / n]; };
/** @param {O} o */
function draw(o) {
  const l = store.chosen(), m = store.chosenItem(), shown = !!l && !!m && maskShown();
  // the mask: the engine's red over its own picture, or greys/edges here
  deps.engine.showMask(shown && view.display === 'red' ? store.engineIndex(/** @type {any} */ (l).id) : -1);
  const r = o.rect(), [ox, oy] = o.origin();
  paint(o.canvas, shown && (view.display === 'grey' || view.display === 'edges') ? m : null, view.display === 'grey' ? 'grey' : 'edges', { left: r.left - ox, top: r.top - oy, width: r.width, height: r.height });
  o.el.dataset.tool = l && m ? m.kind : 'none';
  o.clear();
  if (!l || !m) return;
  if (m.kind === 'linear' && m.a) {
    const a = m.a, f = (m.feather ?? 50) / 100, A = [a[0], a[1]], B = [a[2], a[3]], d = [B[0] - A[0], B[1] - A[1]], P = (/** @type {number} */ t) => [A[0] + t * d[0], A[1] + t * d[1]];
    const n = unit([-d[1], d[0]]), far = 4;   // the lines run across the whole picture (4 widths each way)
    const across = (/** @type {number[]} */ p, /** @type {string} */ cls) => line(o, o.at(p[0] - n[0] * far, p[1] - n[1] * far), o.at(p[0] + n[0] * far, p[1] + n[1] * far), cls);
    if (f > 0.01) { across(P(0.5 - 0.5 * f), 'full'); across(P(0.5 + 0.5 * f), 'none'); }
    across(P(0.5), 'mid');
    const at = (/** @type {number[]} */ p) => o.at(p[0], p[1]), c = at(P(0.5)), dir = unit([at(P(0.5 + 0.01))[0] - c[0], at(P(0.5 + 0.01))[1] - c[1]]), side = [-dir[1], dir[0]];
    handle(o, c[0], c[1], 'pin', 'pin');
    handle(o, c[0] + side[0] * 64, c[1] + side[1] * 64, 'turn', 'turn');
    if (f > 0.01) for (const [t, k] of [[0.5 - 0.5 * f, 'full'], [0.5 + 0.5 * f, 'none']]) { const p = at(P(/** @type {number} */ (t))); handle(o, p[0] - side[0] * 64, p[1] - side[1] * 64, /** @type {string} */ (k), 'edge'); }
  } else if (m.kind === 'radial' && m.a) {
    const a = m.a, f = (m.feather ?? 50) / 100, ell = (/** @type {number} */ k) => Array.from({ length: 72 }, (_, i) => { const t = (i / 72) * 2 * Math.PI; return o.at(a[0] + a[2] * k * Math.cos(t), a[1] + a[3] * k * Math.sin(t)); });
    ring(o, ell(1), 'rim');
    if (f > 0.01 && f < 0.99) ring(o, ell(1 - f), 'inner');
    const c = o.at(a[0], a[1]);
    handle(o, c[0], c[1], 'pin', 'pin');
    for (const [k, x, y] of /** @type {[string, number, number][]} */ ([['x+', a[0] + a[2], a[1]], ['x-', a[0] - a[2], a[1]], ['y+', a[0], a[1] + a[3]], ['y-', a[0], a[1] - a[3]]])) { const p = o.at(x, y); handle(o, p[0], p[1], k, 'rim'); }
  }
  if (m.kind === 'brush' && cursor) {
    const rr = view.brush.size / 2, inner = rr * (view.brush.hardness / 100);
    o.add('circle', { cx: cursor[0], cy: cursor[1], r: rr, class: `ly-brush${view.brush.erase ? ' erase' : ''}` });
    if (inner > 1) o.add('circle', { cx: cursor[0], cy: cursor[1], r: inner, class: 'ly-brush inner' });
  }
}
/** @param {PointerEvent} e @param {O} o */
function hover(e, o) {
  const m = store.chosenItem(); if (m?.kind !== 'brush') return;
  const [ox, oy] = o.origin(); cursor = Number.isFinite(e.clientX) ? [e.clientX - ox, e.clientY - oy] : null; o.redraw();
}
/** @param {PointerEvent} e @param {O} o */
function down(e, o) {
  const l = store.chosen(), m = store.chosenItem(); if (!l || !m) return;
  o.el.setPointerCapture?.(e.pointerId);
  const p = o.where(e), [ox, oy] = o.origin();
  g = { id: e.pointerId, l: l.id, m: m.id, kind: m.kind, x: e.clientX, y: e.clientY, p, a0: m.a ? m.a.slice() : null, f0: (m.feather ?? 50) / 100, on: hit(o, e), began: false, key: `drag:${l.id}:${Date.now()}` };
  if (m.kind === 'brush') { cursor = [e.clientX - ox, e.clientY - oy]; o.redraw(); }
  if (m.kind === 'radial' && !g.on && m.a) { const a = m.a, q = p.q; if (Math.hypot((q[0] - a[0]) / a[2], (q[1] - a[1]) / a[3]) < 1) g.on = 'pin'; }   // inside the rim: the whole of it moves
}
/** @param {PointerEvent} e @param {O} o */
function move(e, o) {
  if (!g) return;
  const moved = Math.hypot(e.clientX - g.x, e.clientY - g.y);
  if (!g.began && moved < 4) return;   // still a tap (or the first finger of a pinch)
  g.began = true;
  const p = o.where(e), q = p.q, [ox, oy] = o.origin();
  if (g.kind === 'brush') { cursor = [e.clientX - ox, e.clientY - oy]; dab(q, !g.stroke); return; }
  if (!g.a0 || !g.on) return;
  const a = g.a0.slice(), dq = [q[0] - g.p.q[0], q[1] - g.p.q[1]];
  if (g.kind === 'linear') {
    const A = [a[0], a[1]], B = [a[2], a[3]], d = [B[0] - A[0], B[1] - A[1]], L = Math.hypot(d[0], d[1]) || 1e-6, u = [d[0] / L, d[1] / L], C = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
    let f = g.f0, C2 = C, u2 = u, Lnew = L;
    if (g.on === 'pin') C2 = [C[0] + dq[0], C[1] + dq[1]];
    else if (g.on === 'turn') { const t = Math.atan2(q[1] - C[1], q[0] - C[0]) - Math.atan2(g.p.q[1] - C[1], g.p.q[0] - C[0]), c = Math.cos(t), s = Math.sin(t); u2 = [u[0] * c - u[1] * s, u[0] * s + u[1] * c]; }
    else {   // an outer line: the fade's width follows it, the middle stays
      const along = (q[0] - C[0]) * u[0] + (q[1] - C[1]) * u[1], half = Math.max(0.002, Math.abs(along));
      Lnew = (2 * half) / Math.max(0.02, f);
    }
    const out = [C2[0] - u2[0] * Lnew / 2, C2[1] - u2[1] * Lnew / 2, C2[0] + u2[0] * Lnew / 2, C2[1] + u2[1] * Lnew / 2];
    store.setItem(g.l, g.m, { a: out.map((v) => +v.toFixed(5)), feather: Math.round(f * 100) }, 'moved', g.key);
    return;
  }
  if (g.kind === 'radial') {
    if (g.on === 'pin') { a[0] += dq[0]; a[1] += dq[1]; }
    else if (g.on[0] === 'x') a[2] = Math.max(0.005, Math.abs(q[0] - a[0]));
    else if (g.on[0] === 'y') a[3] = Math.max(0.005, Math.abs(q[1] - a[1]));
    store.setItem(g.l, g.m, { a: a.map((/** @type {number} */ v) => +v.toFixed(5)) }, 'moved', g.key);
  }
}
/** @param {PointerEvent} e @param {O} o */
function up(e, o) {
  const was = g; g = null;
  if (!was) return;
  if (was.kind === 'brush') {
    if (e.type === 'pointerup' && !was.began && !deps.engine.pinching()) { dab(was.p.q, true, was); }   // a tap leaves one dab
    if (e.pointerType !== 'mouse') cursor = null;
    o.redraw(); return;
  }
  if (e.type !== 'pointerup' || was.began || deps.engine.pinching()) return;
  if (was.kind === 'luma' || was.kind === 'color') {   // a tap picks the tone under it
    const t = deps.engine.toneAt(was.p.u, was.p.v);
    if (t) store.setItem(was.l, was.m, { pick: was.kind === 'color' ? [+t[1].toFixed(5), +t[2].toFixed(5)] : [+t[0].toFixed(5)] }, 'picked');
  }
}
/** Lays the brush at `q` (mask units): a new stroke, or the next point of this one. @param {number[]} q @param {boolean} start @param {any} [gg] */
function dab(q, start, gg = g) {
  if (!gg) return;
  const at = q.map((v) => Math.round(v * 1e5) / 1e5);
  if (start) {
    const t = deps.viewer.transform(), r = Math.hypot(...[0, 1].map((k) => deps.engine.toMask(gg.p.u + view.brush.size / 2 / t.width, gg.p.v)[k] - gg.p.q[k]));
    gg.stroke = { id: Date.now() * 100 + (dabs++ % 100), r: +r.toFixed(6), feather: 1 - view.brush.hardness / 100, flow: view.brush.flow / 100, erase: !!view.brush.erase, pts: at, ...(view.brush.auto && deps.caps().autoMask ? { auto: true } : {}) };
  } else {
    const s = gg.stroke, n = s.pts.length;
    if (Math.hypot(at[0] - s.pts[n - 2], at[1] - s.pts[n - 1]) < s.r / 6) return;
    gg.stroke = { ...s, pts: [...s.pts, ...at] };
  }
  store.stroke(gg.l, gg.m, gg.stroke);
}
