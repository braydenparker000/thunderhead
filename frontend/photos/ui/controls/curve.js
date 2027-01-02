// @ts-check
// The curve editor (docs/design/EDITOR-ARCHITECTURE.md §4.2 Light › Curves): a square of the tone curve over the photo's
// histogram, its points shown and the selected one full, with fine lines to its in and its out. A tap on an empty place adds
// a point on the curve there; a point is dragged by the finger's TRAVEL (it does not jump under the finger, so the finger
// does not hide where it goes), finely while the finger is slow as on every control (slider.js `followFor`); two taps on a
// point, or dragging it far out of the square, remove it (the end points stay); the selected point's in and out are typed
// (`io`, 0..255; a tool puts it where it has room). Keyboard: Tab to the square, ← → pick a point, ↑ ↓ move it, Delete removes it. The curve is drawn through the same monotone cubic the
// engine uses (engine/grade.js `tangents`, copied here so the control has no engine import; tests hold them equal).
import { h, env } from './h.js';
import { number } from './number.js';
import { followFor } from './slider.js';
import { scopeOf, drawScope, hill, sheet, SCOPE_INK } from './scope.js';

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
/** A point moved to (x, y), between its neighbours (an end: as far as the edge, what lies beyond it stays at its height). @param {Pts} pts @param {number} i @param {number} x @param {number} y @returns {Pts} */
export function movePoint(pts, i, x, y) {
  const last = pts.length - 1, lo = i === 0 ? 0 : pts[i - 1][0] + GAP, hi = i === last ? 1 : pts[i + 1][0] - GAP;
  const nx = Math.max(lo, Math.min(hi, x));
  return /** @type {Pts} */ (pts.map((p, k) => (k === i ? [+nx.toFixed(4), +c01(y).toFixed(4)] : p)));
}
/** Without point i (never an end). @param {Pts} pts @param {number} i @returns {Pts} */
export const removePoint = (pts, i) => (i <= 0 || i >= pts.length - 1 ? pts : /** @type {Pts} */ (pts.filter((_, k) => k !== i)));
/** Whether a curve is the identity. @param {Pts | null | undefined} pts */
export const isLinear = (pts) => !pts || (pts[0][0] === 0 && pts[pts.length - 1][0] === 1 && pts.every((p) => Math.abs(p[0] - p[1]) < 1e-4));

export const CURVE_INK = /** @type {Record<string, string>} */ ({ rgb: '#f4f3f0', luma: '#f2e2b6', r: '#ff5c4e', g: '#58d680', b: '#5c96ff' });
const SV = 'http://www.w3.org/2000/svg', PAD = 9;
const s = (/** @type {string} */ tag, /** @type {Record<string, string>} */ a = {}) => { const e = document.createElementNS(SV, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); return e; };

/** A curve editor. `onInput` while a point moves (each display frame at most), `onCommit` once a gesture ends.
 * @param {{ points: Pts | null, channel: string, label?: string, onInput: (p: Pts) => void, onCommit: (p: Pts) => void }} o its box takes the size its tool gives it (CSS) */
export function curveEditor(o) {
  let W = 334, H = 230;   // the curve's own square, CSS pixels (measured once it stands)
  let pts = /** @type {Pts} */ ((o.points && o.points.length >= 2 ? o.points : LINEAR).map((p) => [p[0], p[1]]));
  let sel = Math.min(1, pts.length - 1), ch = o.channel, scope = /** @type {import('./scope.js').Scope | null} */ (null), ghosts = /** @type {{ channel: string, points: Pts }[]} */ ([]);
  const back = h('canvas', { class: 't2-cv-back', 'aria-hidden': 'true' });
  const grid = s('path', { class: 't2-cv-grid' }), diag = s('path', { class: 't2-cv-diag' }), others = s('g'), cross = s('path', { class: 't2-cv-cross' }), line = s('path', { class: 't2-cv-line' }), dots = s('g');
  const svg = s('svg', { class: 't2-cv-svg', 'aria-hidden': 'true' });
  svg.append(grid, diag, others, cross, line, dots);
  const box = h('div', { class: 't2-cv-box', role: 'application', tabindex: '0', 'aria-label': `${o.label || 'Tone curve'}: tap to add a point, drag to move it, two taps remove it` }, back, svg);
  const inS = number({ label: 'In', value: 0, min: 0, max: 255, step: 1, onChange: (v) => { pts = movePoint(pts, sel, v / 255, pts[sel][1]); draw(); o.onCommit(pts); } });
  const outS = number({ label: 'Out', value: 0, min: 0, max: 255, step: 1, onChange: (v) => { pts = movePoint(pts, sel, pts[sel][0], v / 255); draw(); o.onCommit(pts); } });
  const io = h('div', { class: 't2-cv-io' }, h('label', {}, 'In', inS.el), h('label', {}, 'Out', outS.el));
  const X = (/** @type {number} */ u) => (PAD + u * W).toFixed(1), Y = (/** @type {number} */ v) => (PAD + H - v * H).toFixed(1);
  const pathOf = (/** @type {Pts} */ p) => { const m = tangents(p); let d = ''; for (let i = 0; i <= 72; i++) { const x = i / 72; d += `${i ? 'L' : 'M'}${X(x)} ${Y(c01(through(p, x, m)))}`; } return d; };

  function draw() {
    const ink = CURVE_INK[ch] || CURVE_INK.rgb, [u, v] = pts[sel];
    line.setAttribute('d', pathOf(pts)); line.style.stroke = ink;
    cross.setAttribute('d', `M${X(u)} ${Y(0)}V${Y(v)}H${X(0)}`);
    dots.replaceChildren(...pts.flatMap(([pu, pv], i) => { const on = i === sel, c = s('circle', { cx: X(pu), cy: Y(pv), r: on ? '5.5' : '4', class: `t2-cv-pt${on ? ' on' : ''}` }); c.style.stroke = ink; if (on) c.style.fill = ink; const ring = s('circle', { cx: X(pu), cy: Y(pv), r: '10', class: 't2-cv-ring' }); ring.style.stroke = ink; return on ? [ring, c] : [c]; }));
    inS.set(Math.round(u * 255)); outS.set(Math.round(v * 255));
    box.setAttribute('aria-valuetext', `Point ${sel + 1} of ${pts.length}: in ${Math.round(u * 255)}, out ${Math.round(v * 255)}`);
  }
  /** What stands still under a drag: the lines, the other channels' curves and the histogram. */
  function ground() {
    let d = ''; for (let k = 0; k <= 4; k++) d += `M${X(k / 4)} ${Y(0)}V${Y(1)}M${X(0)} ${Y(k / 4)}H${X(1)}`;
    grid.setAttribute('d', d); diag.setAttribute('d', `M${X(0)} ${Y(0)}L${X(1)} ${Y(1)}`);
    others.replaceChildren(...ghosts.filter((g) => g.channel !== ch).map((g) => { const p = s('path', { class: 't2-cv-ghost', d: pathOf(g.points) }); p.style.stroke = CURVE_INK[g.channel] || CURVE_INK.rgb; return p; }));
    const x = sheet(back, W + 2 * PAD, H + 2 * PAD);
    if (!scope) return;
    if (ch === 'rgb' || ch === 'luma') drawScope(x, scope, PAD, PAD + H, W, H * 0.82, { fill: 0.13, line: 0, light: false });
    else { const k = /** @type {'r' | 'g' | 'b'} */ (ch); hill(x, scope[k], PAD, PAD + H, W, H * 0.82); x.fillStyle = `rgba(${SCOPE_INK[k]},.2)`; x.fill(); }
  }
  const fit = () => { const w = box.clientWidth - 2 * PAD, hh = box.clientHeight - 2 * PAD; if (w < 20 || hh < 20 || (w === W && hh === H && svg.hasAttribute('viewBox'))) return; W = w; H = hh; svg.setAttribute('viewBox', `0 0 ${W + 2 * PAD} ${H + 2 * PAD}`); ground(); draw(); };
  new ResizeObserver(fit).observe(box);

  /** @type {null | { id: number, x: number, y: number, lx: number, ly: number, lt: number, v: number, i: number, px: number, py: number, moved: boolean, added: boolean, raf: number }} */
  let d = null, lastTap = { i: -1, t: -1e9 };
  box.addEventListener('pointerdown', (e) => {
    if (d || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const r = box.getBoundingClientRect(), x = e.clientX - r.left - PAD, y = e.clientY - r.top - PAD;
    let best = -1, bd = 26, added = false;
    pts.forEach(([pu, pv], i) => { const dd = Math.hypot(pu * W - x, H - pv * H - y); if (dd < bd) { bd = dd; best = i; } });
    if (best < 0) {
      const [next, i] = addPoint(pts, c01(x / W));
      if (i < 0) return;
      pts = next; best = i; added = true; o.onInput(pts);
    }
    sel = best; draw(); env.tick('detent');
    d = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, lt: e.timeStamp, v: 0, i: best, px: pts[best][0], py: pts[best][1], moved: false, added, raf: 0 };
    try { box.setPointerCapture(e.pointerId); } catch { /* still dragged */ }
  });
  box.addEventListener('pointermove', (e) => {
    if (!d || e.pointerId !== d.id) return;
    if (!d.moved) { if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return; d.moved = true; d.lx = e.clientX; d.ly = e.clientY; d.lt = e.timeStamp; return; }
    const dx = e.clientX - d.lx, dy = e.clientY - d.ly, dt = Math.max(1, e.timeStamp - d.lt); d.lx = e.clientX; d.ly = e.clientY; d.lt = e.timeStamp;
    d.v += (Math.hypot(dx, dy) / dt - d.v) * 0.4;
    const f = followFor(d.v) * env.sensitivity();
    d.px += (dx / W) * f; d.py -= (dy / H) * f;
    const out = d.py < -0.22 || d.py > 1.22;   // dragged far out: shown as going
    box.classList.toggle('removing', out && d.i > 0 && d.i < pts.length - 1);
    if (!out) { d.py = Math.max(-0.2, Math.min(1.2, d.py)); d.px = Math.max(-0.05, Math.min(1.05, d.px)); }
    const was = pts[d.i][1]; pts = movePoint(pts, d.i, d.px, d.py);
    if (was !== pts[d.i][1] && (pts[d.i][1] === 0 || pts[d.i][1] === 1)) env.tick('end');
    if (!d.raf) d.raf = requestAnimationFrame(() => { if (d) d.raf = 0; draw(); o.onInput(pts); });
  });
  const drop = (/** @type {number} */ i) => { pts = removePoint(pts, i); sel = Math.max(0, Math.min(pts.length - 1, i - 1)); lastTap = { i: -1, t: -1e9 }; draw(); env.tick('detent'); o.onCommit(pts); };
  const end = (/** @type {PointerEvent} */ e) => {
    if (!d || e.pointerId !== d.id) return;
    const g = d; d = null; cancelAnimationFrame(g.raf);
    if (box.classList.contains('removing')) { box.classList.remove('removing'); drop(g.i); return; }
    if (!g.moved) {
      if (lastTap.i === g.i && e.timeStamp - lastTap.t < 340 && g.i > 0 && g.i < pts.length - 1) { drop(g.i); return; }
      lastTap = { i: g.i, t: e.timeStamp };
      if (!g.added) return;   // (a tap that only picks a point changes nothing)
    }
    draw(); o.onCommit(pts);
  };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  box.addEventListener('contextmenu', (e) => e.preventDefault());
  box.addEventListener('keydown', (e) => {
    const k = e.key, st = (e.shiftKey ? 10 : 1) / 255;
    if (k === 'ArrowLeft' || k === 'ArrowRight') { e.preventDefault(); sel = Math.max(0, Math.min(pts.length - 1, sel + (k === 'ArrowRight' ? 1 : -1))); draw(); return; }
    if (k === 'ArrowUp' || k === 'ArrowDown') { e.preventDefault(); pts = movePoint(pts, sel, pts[sel][0], pts[sel][1] + (k === 'ArrowUp' ? st : -st)); draw(); o.onCommit(pts); return; }
    if ((k === 'Delete' || k === 'Backspace') && sel > 0 && sel < pts.length - 1) { e.preventDefault(); drop(sel); }
  });
  ground(); draw();
  return {
    el: box, io,
    /** The points from outside (a channel, Undo, a preset): never under the finger. A point put on a straight curve stays while it is
     * still straight (`fresh`: it goes). @param {Pts | null} p @param {string} [channel] @param {boolean} [fresh] */
    set(p, channel = ch, fresh = false) {
      if (d) return;
      const next = /** @type {Pts} */ ((p && p.length >= 2 ? p : LINEAR).map((q) => [q[0], q[1]])), other = channel !== ch;
      if (other) { ch = channel; sel = Math.min(1, next.length - 1); }
      if (!other && (JSON.stringify(next) === JSON.stringify(pts) || (!fresh && next.length === 2 && isLinear(next) && isLinear(pts)))) return;
      pts = next; sel = Math.min(sel, pts.length - 1); if (other) ground(); draw();
    },
    /** Adds a point at input x (the eyedropper: the tone picked in the photo). @param {number} x */
    addAt(x) { const [next, i] = addPoint(pts, c01(x)); if (i < 0) { sel = pts.reduce((b, p, k) => (Math.abs(p[0] - x) < Math.abs(pts[b][0] - x) ? k : b), 0); draw(); return; } pts = next; sel = i; draw(); o.onCommit(pts); },
    /** The photo's histogram behind it. @param {any} hg */
    histogram(hg) { scope = scopeOf(hg); ground(); },
    /** The other channels' curves, drawn faintly under this one. @param {{ channel: string, points: Pts }[]} list */
    ghosts(list) { const k = JSON.stringify(list); if (k === JSON.stringify(ghosts)) return; ghosts = list; ground(); },
    points: () => pts,
  };
}
