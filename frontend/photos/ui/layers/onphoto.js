// @ts-check
// The Layers tab on the photo: the chosen layer's mask shown (the engine's red, or greys or edges drawn here) and its
// handles. A brush paints with one finger (a stroke is one step of the history; erase rubs out); a linear gradient has
// its three lines (full effect, middle, none), the middle's pin moves it and the knob at its end turns it, the outer
// lines set its feather; a radial one has its rim (the four handles size it along each axis), its feather ring inside
// and its centre pin; a range mask picks the tone under a tap. Two fingers always zoom and move the photo instead.
// Every other layer with a place on the picture shows a pin (model.js `pinOf`); a tap on it chooses that layer. A new
// linear or radial gradient is drawn here with one drag (`drawNew`): a one-line hint and Cancel over the photo, then a
// linear one from full effect where the finger starts to none where it lifts, a radial one round where it starts and
// out to where it lifts; it is added as it lifts, one step of the history. Enter places it where `startOf` puts it.
import * as deps from './deps.js';
import * as store from './store.js';
import { maskShown, setView, view } from './view.js';
import { overlay, handle, line, ring, hit } from './overlay.js';
import { paint } from './wet.js';
import { h } from './dom.js';
import { pinOf, drawn } from './model.js';
import { startOf } from './add.js';

/** @typedef {import('./model.js').MaskItem} MaskItem @typedef {ReturnType<typeof overlay>} O */
let o = /** @type {O | null} */ (null), off = () => {}, g = /** @type {any} */ (null), cursor = /** @type {number[] | null} */ (null), dabs = 0;
/** A gradient being drawn: its kind, its hint, and the drag so far (SVG points, and its ends in mask units). */
let drawing = /** @type {null | { kind: 'linear' | 'radial', hint: HTMLElement, id: number, from: number[] | null, to: number[] | null, p0: any, p1: any, key: (e: KeyboardEvent) => void }} */ (null);
const HINTS = { linear: 'Drag from full effect to none', radial: 'Drag from the middle outwards' };

/** Puts the tab's overlay on the photo. */
export function mount() {
  if (o) return;
  o = overlay('layers', { draw, down, move, up, hover, label: 'Photo: one finger works the chosen layer’s mask, two zoom' });
  off = store.listen(() => o?.redraw());
}
export function unmount() { if (g?.kind === 'brush') flushStroke(g); g = null; stopDrawing(); off(); o?.remove(); o = null; deps.engine.showMask(-1); void import('./pick.js').then((p) => p.stop()); }   // (an object being picked, too)

const unit = (/** @type {number[]} */ v) => { const n = Math.hypot(v[0], v[1]) || 1; return [v[0] / n, v[1] / n]; };
/** @param {O} o */
function draw(o) {
  const l = store.chosen(), m = store.chosenItem(), shown = !!l && !!m && maskShown();
  // Route Red Overlay, Greyscale Mask, and Edges directly to the GPU shader (supports AI masks, feather, density, invert & combined items at 60 fps)
  const mode = view.display === 'grey' || view.display === 'edges' ? view.display : 'red';
  deps.engine.showMask(shown && view.display !== 'off' ? store.engineIndex(/** @type {any} */ (l).id) : -1, mode);
  if (o.canvas.width > 0 && o.canvas.height > 0) o.canvas.getContext('2d')?.clearRect(0, 0, o.canvas.width, o.canvas.height);
  o.el.dataset.tool = drawing ? 'draw' : l && m ? m.kind : 'none';
  o.clear();
  if (drawing) { sketch(o); return; }
  // the other layers' pins: a tap chooses one
  for (const x of store.layers()) {
    const at = x.id === l?.id ? null : pinOf(x);
    if (at) { const p = o.at(at[0], at[1]); handle(o, p[0], p[1], `layer:${x.id}`, 'other'); }
  }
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
    const a = m.a, f = (m.feather ?? 50) / 100, th = a[4] || 0, co = Math.cos(th), si = Math.sin(th);
    const pt = (/** @type {number} */ lx, /** @type {number} */ ly) => o.at(a[0] + lx * co - ly * si, a[1] + lx * si + ly * co);
    const ell = (/** @type {number} */ k) => Array.from({ length: 72 }, (_, i) => { const t = (i / 72) * 2 * Math.PI; return pt(a[2] * k * Math.cos(t), a[3] * k * Math.sin(t)); });
    ring(o, ell(1), 'rim');
    if (f > 0.01 && f < 0.99) ring(o, ell(1 - f), 'inner');
    const c = o.at(a[0], a[1]);
    handle(o, c[0], c[1], 'pin', 'pin');
    for (const [k, lx, ly] of /** @type {[string, number, number][]} */ ([['x+', a[2], 0], ['x-', -a[2], 0], ['y+', 0, a[3]], ['y-', 0, -a[3]]])) { const p = pt(lx, ly); handle(o, p[0], p[1], k, 'rim'); }
    if (deps.caps().radialAngle) {
      const top = pt(0, -a[3]), u = unit([top[0] - c[0], top[1] - c[1]]);
      line(o, top, [top[0] + u[0] * 28, top[1] + u[1] * 28], 'mid');
      handle(o, top[0] + u[0] * 28, top[1] + u[1] * 28, 'turn', 'turn');
    }
  }
  if (m.kind === 'brush') {
    const mine = g?.kind === 'brush' && g.stroke ? g.stroke : null, all = m.strokes || [];
    const wet = shown && paint(o, l.id, m.id, mine ? [...all.filter((/** @type {any} */ x) => x.id !== mine.id), mine] : all);
    const strokes = mine && (!wet || mine.erase) ? [mine] : [];   // (its path as a line where its paint is not seen, and where it rubs out)
    const seenIds = new Set();
    for (let i = strokes.length - 1; i >= 0; i--) {
      const st = strokes[i];
      if (!st?.pts?.length || seenIds.has(st.id)) continue;
      seenIds.add(st.id);
      const pts = [];
      for (let k = 0; k + 1 < st.pts.length; k += 2) pts.push(o.at(st.pts[k], st.pts[k + 1]));
      const cls = st.erase ? 'brush-path erase' : 'brush-path';
      if (pts.length >= 2) {
        const d = pts.map(([x, y], idx) => `${idx ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
        o.add('path', { d, class: `ly-line-under ${cls}` });
        o.add('path', { d, class: `ly-line ${cls}` });
      } else if (pts.length === 1) {
        o.add('circle', { cx: pts[0][0], cy: pts[0][1], r: 3, class: `ly-line-under ${cls}` });
        o.add('circle', { cx: pts[0][0], cy: pts[0][1], r: 3, class: `ly-line ${cls}` });
      }
    }
    if (cursor) {
      const rr = view.brush.size / 2, inner = rr * (view.brush.hardness / 100);
      o.add('circle', { cx: cursor[0], cy: cursor[1], r: rr, class: `ly-brush${view.brush.erase ? ' erase' : ''}` });
      if (inner > 1) o.add('circle', { cx: cursor[0], cy: cursor[1], r: inner, class: 'ly-brush inner' });
    }
  }
}
/** @param {PointerEvent} e @param {O} o */
function hover(e, o) {
  const m = store.chosenItem(); if (m?.kind !== 'brush') return;
  const [ox, oy] = o.origin(); cursor = Number.isFinite(e.clientX) ? [e.clientX - ox, e.clientY - oy] : null; o.redraw();
}
/** @param {PointerEvent} e @param {O} o */
function down(e, o) {
  if (drawing) {
    if (/** @type {Element} */ (e.target).closest?.('.ly-draw-hint')) return;   // (its Cancel key)
    o.el.setPointerCapture?.(e.pointerId); const p = o.where(e); Object.assign(drawing, { id: e.pointerId, from: [e.clientX, e.clientY], to: null, p0: p, p1: p }); return;
  }
  const on = hit(o, e);
  if (on.startsWith('layer:')) { store.choose(on.slice(6)); return; }   // another layer's pin
  const l = store.chosen(), m = store.chosenItem(); if (!l || !m) return;
  if (view.adjusting && (on || m.kind === 'brush')) setView({ adjusting: false });   // (a hand on the mask: it is seen again)
  o.el.setPointerCapture?.(e.pointerId);
  const p = o.where(e), [ox, oy] = o.origin();
  g = { id: e.pointerId, l: l.id, m: m.id, kind: m.kind, x: e.clientX, y: e.clientY, p, a0: m.a ? m.a.slice() : null, f0: (m.feather ?? 50) / 100, on: hit(o, e), began: false, key: `drag:${l.id}:${Date.now()}`, flushT: 0, dirty: false };
  if (m.kind === 'brush') { cursor = [e.clientX - ox, e.clientY - oy]; o.redraw(); }
  if (m.kind === 'radial' && !g.on && m.a) {
    const a = m.a, q = p.q, th = a[4] || 0, co = Math.cos(th), si = Math.sin(th), vx = q[0] - a[0], vy = q[1] - a[1];
    if (Math.hypot((vx * co + vy * si) / a[2], (vy * co - vx * si) / a[3]) < 1) g.on = 'pin';
  }
}
/** @param {PointerEvent} e @param {O} o */
function move(e, o) {
  if (drawing) {
    if (e.pointerId !== drawing.id || !drawing.from) return;
    drawing.to = [e.clientX, e.clientY]; drawing.p1 = o.where(e); o.redraw(); return;
  }
  if (!g) return;
  const moved = Math.hypot(e.clientX - g.x, e.clientY - g.y);
  if (!g.began && moved < 4) return;   // still a tap (or the first finger of a pinch)
  g.began = true;
  const p = o.where(e), q = p.q, [ox, oy] = o.origin();
  if (g.kind === 'brush') { cursor = [e.clientX - ox, e.clientY - oy]; dab(q, !g.stroke); o.redraw(); return; }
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
    const th = a[4] || 0, co = Math.cos(th), si = Math.sin(th), vx = q[0] - a[0], vy = q[1] - a[1];
    if (g.on === 'pin') { a[0] += dq[0]; a[1] += dq[1]; }
    else if (g.on === 'turn') {
      const dt = Math.atan2(vy, vx) - Math.atan2(g.p.q[1] - a[1], g.p.q[0] - a[0]);
      a[4] = +(th + dt).toFixed(5);
    } else if (g.on[0] === 'x') a[2] = Math.max(0.005, Math.abs(vx * co + vy * si));
    else if (g.on[0] === 'y') a[3] = Math.max(0.005, Math.abs(vy * co - vx * si));
    store.setItem(g.l, g.m, { a: a.map((/** @type {number} */ v) => +v.toFixed(5)) }, 'moved', g.key);
  }
}
/** Flushes any pending batched brush stroke points to the store immediately. @param {any} gg */
function flushStroke(gg) {
  if (!gg) return;
  if (gg.flushT) { clearTimeout(gg.flushT); gg.flushT = 0; }
  if (gg.dirty && gg.stroke) { gg.dirty = false; gg.sent = true; store.stroke(gg.l, gg.m, gg.stroke); }
}
/** A stroke the second finger of a zoom broke off is taken back whole. @param {any} gg */
function dropStroke(gg) {
  if (gg.flushT) { clearTimeout(gg.flushT); gg.flushT = 0; }
  if (!gg.sent) return;
  const d = deps.doc(); if (d?.open.drop) d.open.drop(`stroke:${gg.stroke.id}`); else store.undo();
}
/** @param {PointerEvent} e @param {O} o */
function up(e, o) {
  if (drawing) { if (e.pointerId === drawing.id) finish(e.type === 'pointerup' && !deps.engine.pinching()); return; }
  const was = g; g = null;
  if (!was) return;
  if (was.kind === 'brush') {
    if (e.type === 'pointerup' && !was.began && !deps.engine.pinching()) { dab(was.p.q, true, was, true); }   // a tap leaves one dab
    else if (e.type === 'pointerup' && !deps.engine.pinching()) flushStroke(was);
    else dropStroke(was);   // (a second finger came down: it was the start of a zoom, not a stroke)
    if (e.pointerType !== 'mouse') cursor = null;
    o.redraw(); return;
  }
  if (e.type !== 'pointerup' || was.began || deps.engine.pinching()) return;
  if (was.kind === 'luma' || was.kind === 'color') {   // a tap picks the tone under it
    const t = deps.engine.toneAt(was.p.u, was.p.v);
    if (t) store.setItem(was.l, was.m, { pick: was.kind === 'color' ? [+t[1].toFixed(5), +t[2].toFixed(5)] : [+t[0].toFixed(5)] }, 'picked');
  }
}
/** Lays the brush at `q` (mask units): a new stroke, or the next point of this one. Commits to store every 100 ms while
 * dragging (or immediately when `now` is true), keeping live SVG feedback at 60 fps.
 * @param {number[]} q @param {boolean} start @param {any} [gg] @param {boolean} [now] */
function dab(q, start, gg = g, now = false) {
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
  gg.dirty = true;
  if (now || start) { flushStroke(gg); return; }
  if (!gg.flushT) gg.flushT = window.setTimeout(() => flushStroke(gg), 100);
}

// ---- a new gradient, drawn with one drag ------------------------------------------------------------------------------
/** Starts drawing a new `kind` on the photo: the hint and Cancel show over it until a drag lifts or Cancel is pressed.
 * @param {'linear' | 'radial'} kind */
export function drawNew(kind) {
  stopDrawing();
  if (!o) mount();
  const cancel = h('button', { type: 'button', onclick: () => stopDrawing() }, 'Cancel');
  const hint = h('div', { class: 'ly-draw-hint', role: 'status' }, h('span', {}, HINTS[kind]), cancel);
  const key = (/** @type {KeyboardEvent} */ e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stopDrawing(); }
    else if (e.key === 'Enter' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); e.stopPropagation(); const k = kind; stopDrawing(); store.addLayer(k, startOf(k)); }   // (no finger: where it is placed by default)
  };
  drawing = { kind, hint, id: -1, from: null, to: null, p0: null, p1: null, key };
  o?.el.append(hint);
  addEventListener('keydown', key, true);
  o?.redraw();
}
/** Whether a gradient is being drawn (tests, the tab). */
export const drawingNow = () => drawing?.kind || '';
function stopDrawing() {
  if (!drawing) return;
  drawing.hint.remove(); removeEventListener('keydown', drawing.key, true); drawing = null;
  o?.redraw();
}
/** The drag lifted: the layer is added as drawn, unless the drag was too short to be one (then it waits for another).
 * @param {boolean} keep */
function finish(keep) {
  const d = drawing; if (!d) return;
  const from = d.from, to = d.to;
  if (!keep || !from || !to || Math.hypot(to[0] - from[0], to[1] - from[1]) < 12) { Object.assign(d, { id: -1, from: null, to: null }); o?.redraw(); return; }
  const kind = d.kind, a = d.p0.q, b = d.p1.q;
  let shape;
  if (kind === 'linear') shape = drawn('linear', a, b);
  else {   // a circle on the screen: its radius in px taken along each axis of the picture to mask units
    const t = deps.viewer.transform(), px = Math.hypot(to[0] - from[0], to[1] - from[1]), P = deps.engine.toMask;
    const rx = P(d.p0.u + px / t.width, d.p0.v), ry = P(d.p0.u, d.p0.v + px / t.height);
    shape = drawn('radial', a, [Math.hypot(rx[0] - a[0], rx[1] - a[1]), Math.hypot(ry[0] - a[0], ry[1] - a[1])]);
  }
  stopDrawing();
  store.addLayer(kind, shape);
}
/** What the drag would make, drawn as the finger moves: the linear's full and none lines, the radial's rim. @param {O} o */
function sketch(o) {
  const d = drawing; if (!d?.from || !d.to) return;
  const [ox, oy] = o.origin(), A = [d.from[0] - ox, d.from[1] - oy], B = [d.to[0] - ox, d.to[1] - oy];
  if (d.kind === 'linear') {
    const n = unit([-(B[1] - A[1]), B[0] - A[0]]), far = 4000;
    for (const [p, cls] of /** @type {[number[], string][]} */ ([[A, 'full'], [B, 'none']])) line(o, [p[0] - n[0] * far, p[1] - n[1] * far], [p[0] + n[0] * far, p[1] + n[1] * far], cls);
    line(o, A, B, 'mid');
  } else {
    const r = Math.hypot(B[0] - A[0], B[1] - A[1]);
    ring(o, Array.from({ length: 72 }, (_, i) => [A[0] + r * Math.cos((i / 72) * 2 * Math.PI), A[1] + r * Math.sin((i / 72) * 2 * Math.PI)]), 'rim');
  }
  handle(o, A[0], A[1], 'start', 'pin');
}
