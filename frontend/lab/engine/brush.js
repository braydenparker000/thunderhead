// @ts-check
// Painted masks (local.js): a brush mask's weight is a small picture of its own, one layer of a texture the frame
// pass reads between its four nearest values. A stroke is kept as the points a finger went through, in mask units,
// and is laid down here as soft round dabs along that path, so it can be drawn again at any time (after Undo, on
// the next visit) and comes out the same.

import { gate, refAt } from './brush-auto.js';

/** @typedef {{ id: number, r: number, feather: number, flow: number, erase: boolean, pts: number[], opacity?: number, auto?: boolean }} Stroke
 * `r`: the brush's radius in mask units; `feather` 0..1: how much of the radius fades out; `flow` 0..1: how much one
 * dab lays down; `pts`: x, y, x, y … in mask units; `opacity` 0..1 (absent: 1): the most the stroke builds up to, however often
 * it passes (Lightroom's Density); `auto`: the Auto mask (brush-auto.js), its dabs laid only where the picture is like where
 * the stroke began, read from the photo's guide (none: laid whole) */
// painted masks a photo can have; a layer's longer side in pixels: 2048 since 2026-11-30 (1024 before: on a 40 MP photo a
// layer's pixel was 7.5 of the sensor's, and the frame pass's reading between them softened a hard brush's edge over ~15
// sensor pixels at 100 %). Four layers are 11 MB on the GPU (r8) and, while painted, 6 MB each here; strokes are kept in
// mask units, so a saved stroke is laid again the same, its edge only crisper (tests/lab-engine-quality-brush.test.mjs)
// WP3 (2026-12-02): 8 layers, shared by brush items and frozen AI rasters (§2.2 allows 8 of each; 8 slots is 22 MB at most,
// the resident budget's M1 23 MB: §1.6), and the texture holds only as many layers as are used (4, then 8)
export const LAYERS = 8, LONG = 2048;

/** Lays a stroke's dabs on a layer, from its point `from` on (0: all of it). The dabs fall at the same places
 * whether a stroke is laid at once or as it grows. Returns the rectangle touched [x0, y0, x1, y1), or null.
 * @param {Uint16Array} d the layer, W × H, 0..65535 @param {number} W @param {number} H @param {Stroke} s @param {number} from
 * @param {import('./brush-auto.js').Guide | null} [guide] the photo's guide, for a stroke with `auto` */
export function lay(d, W, H, s, from = 0, guide = null) {
  const G = s.auto && guide && s.pts.length >= 2 ? guide : null, ref = G ? refAt(G, s.pts[0], s.pts[1], s.r / 2) : null;
  const R = Math.max(0.75, s.r * W), step = Math.max(0.75, R / 4), soft = Math.min(1, Math.max(0, s.feather)), p = s.pts;
  let box = /** @type {number[] | null} */ (null);
  const dab = (/** @type {number} */ cx, /** @type {number} */ cy) => {
    const x0 = Math.max(0, Math.floor(cx - R)), x1 = Math.min(W, Math.ceil(cx + R) + 1), y0 = Math.max(0, Math.floor(cy - R)), y1 = Math.min(H, Math.ceil(cy + R) + 1);
    if (x0 >= x1 || y0 >= y1) return;
    box = box ? [Math.min(box[0], x0), Math.min(box[1], y0), Math.max(box[2], x1), Math.max(box[3], y1)] : [x0, y0, x1, y1];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const t = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / R;
      if (t >= 1) continue;
      const e = soft > 0 ? Math.min(1, (1 - t) / soft) : 1, i = y * W + x, v = d[i] / 65535;
      const a = s.flow * e * e * (3 - 2 * e) * (G && ref ? gate(G, ref, (x + 0.5) / W, (y + 0.5) / W) : 1);
      if (a <= 0) continue;
      const cap = s.opacity ?? 1;
      d[i] = Math.round((s.erase ? v * (1 - a) : cap >= 1 ? v + (1 - v) * a : v < cap ? v + (cap - v) * a : v) * 65535);
    }
  };
  for (let k = Math.max(0, from); k < p.length / 2; k++) {
    const x = p[k * 2] * W, y = p[k * 2 + 1] * W;
    if (k === 0) { dab(x, y); continue; }
    const px = p[k * 2 - 2] * W, py = p[k * 2 - 1] * W, n = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / step));
    for (let j = 1; j <= n; j++) dab(px + ((x - px) * j) / n, py + ((y - py) * j) / n);
  }
  return box;
}

/** The painted layers of one photo. @param {GPUDevice} device @param {number} uw @param {number} uh the upright, uncropped picture's size */
export function brushes(device, uw, uh) {
  const W = uw >= uh ? LONG : Math.max(1, Math.round((LONG * uw) / uh)), H = uw >= uh ? Math.max(1, Math.round((LONG * uh) / uw)) : LONG;
  let tex = device.createTexture({ size: [1, 1, 1], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST }), depth = 0;
  /** What each layer holds: its values, and the strokes laid on it as [id, points] (or the raster it holds; the guide its Auto strokes were laid against) @type {{ d: Uint16Array, on: number[][], raster?: any, guide?: any }[]} */
  const layers = [];
  const send = (/** @type {number} */ l, /** @type {number[]} */ [x0, y0, x1, y1]) => {
    const w = x1 - x0, h = y1 - y0, b = new Uint8Array(w * h), d = layers[l].d;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b[y * w + x] = d[(y0 + y) * W + x0 + x] >> 8;
    device.queue.writeTexture({ texture: tex, origin: [x0, y0, l] }, b, { bytesPerRow: w }, [w, h]);
  };
  return {
    /** The texture as the frame pass binds it. */
    view: () => tex.createView({ dimension: '2d-array' }),
    /** Brings the layers up to date with the painted and frozen mask items, in their order (the first LAYERS of them: local.js
     * `paints`): a brush item's strokes (one that only grew is carried on from where it stood; anything else is laid again
     * from nothing), or an AI item's frozen raster (`raster.data`, r8 rows of `raster.w`, resampled to the layer). True when
     * the texture itself was made anew, so whoever binds it must bind again. A stroke with Auto is laid against `guide`
     * (brush-auto.js); a guide that came or changed lays every such layer again. @param {any[]} items
     * @param {import('./brush-auto.js').Guide | null} [guide] */
    sync(items, guide = null) {
      const mine = (items || []).slice(0, LAYERS), want = mine.length > 4 ? 8 : mine.length ? 4 : 0;
      let made = false;
      if (want > depth) {
        const old = layers.slice(); tex.destroy(); tex = device.createTexture({ size: [W, H, want], format: 'r8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
        depth = want; made = true; old.forEach((L, l) => { if (L.on.length || L.raster) send(l, [0, 0, W, H]); });
      }
      mine.forEach((m, l) => {
        if (m.raster) {
          const r = m.raster, had = layers[l];
          if (had?.raster === r) return;
          const d = had ? had.d : new Uint16Array(W * H);
          if (r.data) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) d[y * W + x] = r.data[Math.min(r.h - 1, Math.floor(((y + 0.5) * r.h) / H)) * r.w + Math.min(r.w - 1, Math.floor(((x + 0.5) * r.w) / W))] * 257;
          else d.fill(0);
          layers[l] = { d, on: [], raster: r }; send(l, [0, 0, W, H]);
          return;
        }
        const strokes = /** @type {Stroke[]} */ (m.strokes || []), had = layers[l]?.raster ? undefined : layers[l], on = had?.on || [];
        const auto = strokes.some((s) => s.auto), grew = !!had && (!auto || had.guide === guide) && on.length <= strokes.length && on.every(([id, n], k) => strokes[k].id === id && (k === on.length - 1 ? strokes[k].pts.length >= n : strokes[k].pts.length === n));
        const existed = !!layers[l];
        if (!grew) { layers[l] = { d: existed ? layers[l].d.fill(0) : new Uint16Array(W * H), on: [] }; }
        const L = layers[l]; let box = grew ? null : (existed ? [0, 0, W, H] : null);
        strokes.forEach((s, k) => {
          const from = grew && k < L.on.length ? L.on[k][1] / 2 : 0;
          if (from * 2 >= s.pts.length) return;
          const b = lay(L.d, W, H, s, from, guide);
          if (b) box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b;
        });
        L.on = strokes.map((s) => [s.id, s.pts.length]); L.guide = auto ? guide : null;
        if (box) send(l, box);
      });
      for (let l = mine.length; l < layers.length; l++) if (layers[l].on.length || layers[l].raster) { layers[l].d.fill(0); layers[l].on = []; delete layers[l].raster; send(l, [0, 0, W, H]); }   // a layer whose mask is gone
      return made;
    },
    destroy: () => tex.destroy(),
  };
}
