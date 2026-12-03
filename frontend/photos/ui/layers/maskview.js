// @ts-check
// A layer's mask as the photo shows it in greys (white: the layer's full effect) or by its edges, for the Mask display
// modes the engine does not draw itself (it draws only its red overlay: wgsl.js). The weight at each place is the
// engine's own rule (engine/local.js `weigh`) for the layer's item, evaluated here on a grid over the shown picture: the
// gradients from their numbers, a brush from its strokes laid as engine/brush.js lays them, a range from the tone the
// engine reads at each grid point (`toneAt`). A preview, so at a fraction of the screen's resolution, smoothed up.
import * as deps from './deps.js';
import { brush } from './engine.js';
const { lay } = brush;

/** @typedef {import('./model.js').MaskItem} MaskItem */
const smooth = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** The brush layers laid once per set of strokes. */
const painted = new WeakMap();
/** A brush item's strokes as a raster (mask units × `W`). @param {any[]} strokes */
function rasterOf(strokes) {
  let r = painted.get(strokes);
  if (r) return r;
  const [uw, uh] = deps.engine.uncropped(), W = 512, H = Math.max(1, Math.round((W * uh) / uw)), d = new Uint16Array(W * H);
  for (const st of strokes) lay(d, W, H, st, 0);
  r = { d, W, H }; painted.set(strokes, r);
  return r;
}
let tones = { key: '', n: 0, m: 0, t: /** @type {Float32Array | null} */ (null) };
/** The engine's tone on a grid of the shown picture (lightness, colour a, colour b), made once per crop and photo. @param {number} n @param {number} m */
function toneGrid(n, m) {
  const key = `${deps.engine.id()}|${JSON.stringify(deps.engine.geo())}|${n}x${m}`;
  if (tones.key === key && tones.t) return tones.t;
  const t = new Float32Array(n * m * 3);
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const v = deps.engine.toneAt((i + 0.5) / n, (j + 0.5) / m); if (v) t.set(v, (j * n + i) * 3); }
  tones = { key, n, m, t };
  return t;
}
/** The item's weight (0..1) on an n × m grid of the shown picture. @param {MaskItem} it @param {number} n @param {number} m */
export function weights(it, n, m) {
  const w = new Float32Array(n * m), f = (it.feather ?? 50) / 100, range = (it.range ?? 30) / 100, a = it.a, p = it.pick, amount = (it.amount ?? 100) / 100;
  const tone = it.kind === 'luma' || it.kind === 'color' ? (p ? toneGrid(Math.min(n, 160), Math.min(m, 160)) : null) : null, tn = Math.min(n, 160), tm = Math.min(m, 160);
  const br = it.kind === 'brush' ? rasterOf(it.strokes || []) : null;
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n, v = (j + 0.5) / m;
    let x = 0;
    if (it.kind === 'all') x = 1;
    else if (it.kind === 'linear' && a) { const q = deps.engine.toMask(u, v), dx = a[2] - a[0], dy = a[3] - a[1], t = ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / Math.max(dx * dx + dy * dy, 1e-9); x = 1 - smooth(0.5 - 0.5 * f, 0.5 + 0.5 * f + 1e-4, t); }
    else if (it.kind === 'radial' && a) { const q = deps.engine.toMask(u, v), d = Math.hypot((q[0] - a[0]) / Math.max(a[2], 1e-5), (q[1] - a[1]) / Math.max(a[3], 1e-5)); x = 1 - smooth(1 - f, 1.0001, d); }
    else if (br) { const q = deps.engine.toMask(u, v), X = Math.min(br.W - 1, Math.max(0, Math.floor(q[0] * br.W))), Y = Math.min(br.H - 1, Math.max(0, Math.floor(q[1] * br.W))); x = br.d[Y * br.W + X] / 65535; }
    else if (tone && p) {
      const k = (Math.min(tm - 1, Math.floor(v * tm)) * tn + Math.min(tn - 1, Math.floor(u * tn))) * 3;
      if (it.kind === 'color') { const s = 0.01 + 0.3 * range * range; x = 1 - smooth(s * (1 - f), s * 1.0001, Math.hypot(tone[k + 1] - p[0], tone[k + 2] - p[1])); }
      else { const s = 0.03 + 0.5 * range; x = 1 - smooth(s * (1 - f), s * 1.0001, Math.abs(tone[k] - p[0])); }
    }
    w[j * n + i] = (it.invert ? 1 - x : x) * amount;
  }
  return w;
}
let cached = { key: '', w: new Float32Array(0) };
/** Draws the mask on the overlay's canvas, over the photo's rectangle: greys, or its edges (where the weight crosses a
 * half). @param {HTMLCanvasElement} c @param {MaskItem | null} it @param {'grey' | 'edges' | 'none'} how @param {{ left: number, top: number, width: number, height: number }} r the photo's rect in the canvas's own pixels */
export function paint(c, it, how, r) {
  const W = c.clientWidth, H = c.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
  if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
  if (!it || how === 'none' || r.width < 2) return;
  // the grid is the picture's, not the screen's: a pinch only moves and scales the same weights (made again only when the mask or the crop changes)
  const n = 240, m = Math.max(8, Math.round((n * r.height) / r.width)), st = it.strokes, key = JSON.stringify([{ ...it, strokes: st ? [st.length, st[st.length - 1]?.id, st[st.length - 1]?.pts.length] : 0 }, deps.engine.geo(), m, deps.engine.id()]);
  if (cached.key !== key) cached = { key, w: weights(it, n, m) };
  const w = cached.w;
  const im = new ImageData(n, m);
  for (let k = 0; k < n * m; k++) {
    if (how === 'grey') { const v = Math.round(w[k] * 255); im.data.set([v, v, v, 255], k * 4); continue; }
    const i = k % n, j = (k / n) | 0, here = w[k] >= 0.5, edge = (i + 1 < n && (w[k + 1] >= 0.5) !== here) || (j + 1 < m && (w[k + n] >= 0.5) !== here);
    if (edge) im.data.set([255, 90, 95, 255], k * 4);
  }
  const off = new OffscreenCanvas(n, m); /** @type {OffscreenCanvasRenderingContext2D} */ (off.getContext('2d')).putImageData(im, 0, 0);
  g.imageSmoothingEnabled = how === 'grey';
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.drawImage(off, r.left, r.top, r.width, r.height);
}
