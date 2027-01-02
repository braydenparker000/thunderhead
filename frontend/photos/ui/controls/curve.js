// @ts-check
// The curve editor (docs/design/EDITOR-ARCHITECTURE.md §4.2 Light › Curves): a square of the tone curve over the photo's
// histogram, its points shown and the selected one ringed. A tap on an empty place adds a point on the curve there; a
// point is dragged by the finger's TRAVEL (it does not jump under the finger, so the finger does not hide where it
// goes), slower after holding it still (fine, ÷4); two taps on a point, or dragging it far out of the square, remove it
// (the end points stay); the selected point's input and output are typed or stepped below (0..255). Keyboard: Tab to the
// square, ← → pick a point, ↑ ↓ move it, Delete removes it. The curve is drawn through the same monotone cubic the
// engine uses (engine/grade.js `tangents`, copied here so the control has no engine import; tests hold them equal).
import { h } from './h.js';
import { stepper } from './basic.js';
import { icon } from './icons.js';

/** @typedef {[number, number][]} Pts */
/** Fritsch–Carlson monotone tangents, as engine/grade.js. @param {Pts} pts @returns {number[]} */
export function tangents(pts) {
  const n = pts.length, dk = /** @type {number[]} */ ([]), m = /** @type {number[]} */ ([]);
  for (let i = 0; i < n - 1; i++) dk.push((pts[i + 1][1] - pts[i][1]) / Math.max(1e-6, pts[i + 1][0] - pts[i][0]));
  for (let i = 0; i < n; i++) m.push(i === 0 ? dk[0] : i === n - 1 ? dk[n - 2] : dk[i - 1] * dk[i] <= 0 ? 0 : (dk[i - 1] + dk[i]) / 2);
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(dk[i]) < 1e-9) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / dk[i], b = m[i + 1] / dk[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * dk[i]; m[i + 1] = t * b * dk[i]; }
  }
  return m;
}
/** The curve at x. @param {Pts} pts @param {number} x @param {number[]} [m] */
export function through(pts, x, m = tangents(pts)) {
  const n = pts.length;
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < n - 1; i++) if (x <= pts[i + 1][0]) {
    const hh = pts[i + 1][0] - pts[i][0], t = (x - pts[i][0]) / (hh || 1), t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * pts[i][1] + (t3 - 2 * t2 + t) * hh * m[i] + (-2 * t3 + 3 * t2) * pts[i + 1][1] + (t3 - t2) * hh * m[i + 1];
  }
  return pts[n - 1][1];
}
export const LINEAR = /** @type {Pts} */ ([[0, 0], [1, 1]]);
/** The presets (§ task: linear, medium contrast, strong contrast, film: a lifted black and a soft shoulder). */
export const PRESETS = /** @type {Record<string, Pts>} */ ({
  Linear: [[0, 0], [1, 1]],
  'Medium contrast': [[0, 0], [0.25, 0.21], [0.5, 0.5], [0.75, 0.8], [1, 1]],
  'Strong contrast': [[0, 0], [0.25, 0.17], [0.5, 0.5], [0.75, 0.85], [1, 1]],
  Film: [[0, 0.06], [0.2, 0.17], [0.5, 0.52], [0.8, 0.86], [1, 0.95]],
});
const GAP = 0.01, MAX = 16;
const c01 = (/** @type {number} */ v) => Math.max(0, Math.min(1, v));
/** The points with one added at x on the curve (y as the curve is there). Its index, or -1 when too near another / too many.
 * @param {Pts} pts @param {number} x @param {number} [y] @returns {[Pts, number]} */
export function addPoint(pts, x, y = through(pts, x)) {
  if (pts.length >= MAX || pts.some((p) => Math.abs(p[0] - x) < GAP * 2)) return [pts, -1];
  const next = /** @type {Pts} */ ([...pts, [c01(x), c01(y)]]).sort((a, b) => a[0] - b[0]);
  return [next, next.findIndex((p) => p[0] === c01(x))];
}
/** A point moved to (x, y): an end point keeps its x; an inner one stays between its neighbours. @param {Pts} pts @param {number} i @param {number} x @param {number} y @returns {Pts} */
export function movePoint(pts, i, x, y) {
  const last = pts.length - 1, lo = i === 0 ? 0 : pts[i - 1][0] + GAP, hi = i === last ? 1 : pts[i + 1][0] - GAP;
  const nx = i === 0 || i === last ? pts[i][0] : Math.max(lo, Math.min(hi, x));
  return /** @type {Pts} */ (pts.map((p, k) => (k === i ? [+nx.toFixed(4), +c01(y).toFixed(4)] : p)));
}
/** Without point i (never an end). @param {Pts} pts @param {number} i @returns {Pts} */
export const removePoint = (pts, i) => (i <= 0 || i >= pts.length - 1 ? pts : /** @type {Pts} */ (pts.filter((_, k) => k !== i)));
/** Whether a curve is the identity. @param {Pts | null | undefined} pts */
export const isLinear = (pts) => !pts || pts.every((p) => Math.abs(p[0] - p[1]) < 1e-4);

const INK = /** @type {Record<string, string>} */ ({ rgb: '#f2f2f2', luma: '#f2e2b6', r: '#ff6b6b', g: '#5fd38d', b: '#6aa2ff' });
const SV = 'http://www.w3.org/2000/svg';
const s = (/** @type {string} */ tag, /** @type {Record<string, string>} */ a = {}) => { const e = document.createElementNS(SV, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); return e; };

/** A curve editor. `onInput` while a point moves (each display frame at most), `onCommit` once a gesture ends.
 * @param {{ points: Pts | null, channel: string, label?: string, onInput: (p: Pts) => void, onCommit: (p: Pts) => void, wide?: number }} o `wide`: its width over its height */
export function curveEditor(o) {
  const W = Math.round(256 * (o.wide || 1)), g4 = (/** @type {number} */ k) => (W * k) / 4;
  let pts = /** @type {Pts} */ ((o.points && o.points.length >= 2 ? o.points : LINEAR).map((p) => [p[0], p[1]]));
  let sel = Math.min(1, pts.length - 1), ch = o.channel;
  const hist = s('path', { class: 't2-cv-hist' }), grid = s('path', { class: 't2-cv-grid', d: `M${g4(1)} 0V256M${g4(2)} 0V256M${g4(3)} 0V256M0 64H${W}M0 128H${W}M0 192H${W}` });
  const diag = s('path', { class: 't2-cv-diag', d: `M0 256L${W} 0` }), line = s('path', { class: 't2-cv-line' }), dots = s('g');
  const svg = s('svg', { viewBox: `-6 -6 ${W + 12} 268`, class: 't2-cv-svg', 'aria-hidden': 'true' });
  svg.append(hist, grid, diag, line, dots);
  const box = h('div', { class: 't2-cv-box', role: 'application', tabindex: '0', 'aria-label': `${o.label || 'Tone curve'}: tap to add a point, drag to move it, two taps remove it` }, svg);
  box.style.aspectRatio = `${W + 12} / 268`;
  const inS = stepper({ label: 'In', value: 0, min: 0, max: 255, step: 1, onChange: (v) => { pts = movePoint(pts, sel, v / 255, pts[sel][1]); draw(); o.onCommit(pts); } });
  const outS = stepper({ label: 'Out', value: 0, min: 0, max: 255, step: 1, onChange: (v) => { pts = movePoint(pts, sel, pts[sel][0], v / 255); draw(); o.onCommit(pts); } });
  const del = h('button', { type: 'button', class: 't2-key', 'aria-label': 'Delete the selected point' }, icon('trash', 20));
  del.addEventListener('click', () => { if (sel > 0 && sel < pts.length - 1) { pts = removePoint(pts, sel); sel = Math.max(0, sel - 1); draw(); o.onCommit(pts); } });
  const el = h('div', { class: 't2-cv' }, box, h('div', { class: 't2-cv-io' }, inS.el, outS.el, del));

  function draw() {
    const m = tangents(pts), X = (/** @type {number} */ u) => (u * W).toFixed(1), Y = (/** @type {number} */ v) => (256 - v * 256).toFixed(1);
    let d = `M${X(0)} ${Y(through(pts, 0, m))}`;
    for (let i = 1; i <= 64; i++) { const x = i / 64; d += `L${X(x)} ${Y(Math.max(0, Math.min(1, through(pts, x, m))))}`; }
    line.setAttribute('d', d); line.style.stroke = INK[ch] || INK.rgb;
    dots.replaceChildren(...pts.map(([u, v], i) => s('circle', { cx: X(u), cy: Y(v), r: i === sel ? '7' : '5', class: `t2-cv-pt${i === sel ? ' on' : ''}` })));
    inS.set(Math.round(pts[sel][0] * 255)); outS.set(Math.round(pts[sel][1] * 255));
    del.disabled = sel <= 0 || sel >= pts.length - 1;
    box.setAttribute('aria-valuetext', `Point ${sel + 1} of ${pts.length}: in ${Math.round(pts[sel][0] * 255)}, out ${Math.round(pts[sel][1] * 255)}`);
  }

  /** @type {null | { id: number, x: number, y: number, w: number, left: number, top: number, i: number, p0: [number, number], fine: boolean, moved: boolean, t: number, timer: number, raf: number }} */
  let d = null, lastTap = { i: -1, t: -1e9 };
  box.addEventListener('pointerdown', (e) => {
    if (d) return;
    const r = svg.getBoundingClientRect(), k = r.width / (W + 12), u = ((e.clientX - r.left) / k - 6) / W, v = 1 - ((e.clientY - r.top) / k - 6) / 256;
    let best = -1, bd = 20;
    pts.forEach(([pu, pv], i) => { const dd = Math.hypot((pu - u) * W, (pv - v) * 256); if (dd < bd) { bd = dd; best = i; } });
    if (best < 0) {
      const [next, i] = addPoint(pts, c01(u));
      if (i < 0) return;
      pts = next; best = i; o.onInput(pts);
    }
    sel = best; draw();
    d = { id: e.pointerId, x: e.clientX, y: e.clientY, w: r.width * (W / (W + 12)), left: r.left, top: r.top, i: best, p0: [pts[best][0], pts[best][1]], fine: false, moved: false, t: e.timeStamp, timer: 0, raf: 0 };
    d.timer = window.setTimeout(() => { if (d && !d.moved) { d.fine = true; box.classList.add('fine'); } }, 350);
    try { box.setPointerCapture(e.pointerId); } catch { /* still dragged */ }
  });
  box.addEventListener('pointermove', (e) => {
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true; clearTimeout(d.timer);
    const f = d.fine ? 0.25 : 1, x = d.p0[0] + (dx / d.w) * f, y = d.p0[1] - ((dy * W) / 256 / d.w) * f;
    const out = y < -0.25 || y > 1.25;   // dragged far out: shown as going
    box.classList.toggle('removing', out && d.i > 0 && d.i < pts.length - 1);
    pts = movePoint(pts, d.i, x, y);
    if (!d.raf) d.raf = requestAnimationFrame(() => { if (d) d.raf = 0; draw(); o.onInput(pts); });
  });
  const end = (/** @type {PointerEvent} */ e) => {
    if (!d || e.pointerId !== d.id) return;
    const g = d; d = null; clearTimeout(g.timer); cancelAnimationFrame(g.raf); box.classList.remove('fine');
    if (box.classList.contains('removing')) { box.classList.remove('removing'); pts = removePoint(pts, g.i); sel = Math.max(0, Math.min(sel, pts.length - 1) - (g.i === sel ? 1 : 0)); draw(); o.onCommit(pts); return; }
    if (!g.moved) {
      if (lastTap.i === g.i && e.timeStamp - lastTap.t < 320 && g.i > 0 && g.i < pts.length - 1) { pts = removePoint(pts, g.i); sel = g.i - 1; lastTap = { i: -1, t: -1e9 }; draw(); o.onCommit(pts); return; }
      lastTap = { i: g.i, t: e.timeStamp };
    }
    draw(); o.onCommit(pts);
  };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  box.addEventListener('keydown', (e) => {
    const k = e.key, st = (e.shiftKey ? 10 : 1) / 255;
    if (k === 'ArrowLeft' || k === 'ArrowRight') { e.preventDefault(); sel = Math.max(0, Math.min(pts.length - 1, sel + (k === 'ArrowRight' ? 1 : -1))); draw(); return; }
    if (k === 'ArrowUp' || k === 'ArrowDown') { e.preventDefault(); pts = movePoint(pts, sel, pts[sel][0], pts[sel][1] + (k === 'ArrowUp' ? st : -st)); draw(); o.onCommit(pts); return; }
    if ((k === 'Delete' || k === 'Backspace') && sel > 0 && sel < pts.length - 1) { e.preventDefault(); pts = removePoint(pts, sel); sel -= 1; draw(); o.onCommit(pts); }
  });
  draw();
  return {
    el,
    /** The points from outside (a channel, Undo, a preset): never under the finger. @param {Pts | null} p @param {string} [channel] */
    set(p, channel = ch) {
      if (d) return;
      const next = /** @type {Pts} */ ((p && p.length >= 2 ? p : LINEAR).map((q) => [q[0], q[1]]));
      if (channel !== ch) { ch = channel; sel = Math.min(1, next.length - 1); }
      if (JSON.stringify(next) === JSON.stringify(pts) && channel === ch) { draw(); return; }
      pts = next; sel = Math.min(sel, pts.length - 1); draw();
    },
    /** Adds a point at input x (the eyedropper: the tone picked in the photo). @param {number} x */
    addAt(x) { const [next, i] = addPoint(pts, c01(x)); if (i < 0) { sel = pts.reduce((b, p, k) => (Math.abs(p[0] - x) < Math.abs(pts[b][0] - x) ? k : b), 0); draw(); return; } pts = next; sel = i; draw(); o.onCommit(pts); },
    /** The histogram behind it: 256 bins of luma (or of the channel). @param {ArrayLike<number> | null} bins */
    histogram(bins) {
      if (!bins) { hist.setAttribute('d', ''); return; }
      let top = 1; for (let i = 2; i < 254; i++) top = Math.max(top, bins[i]);
      let p = 'M0 256';
      for (let i = 0; i < 256; i += 2) p += `L${((i / 256) * W).toFixed(1)} ${(256 - Math.min(1, bins[i] / top) * 230).toFixed(1)}`;
      hist.setAttribute('d', `${p}L${W} 256Z`);
    },
    points: () => pts,
  };
}
