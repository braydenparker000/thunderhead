// @ts-check
// Masks: adjustments that reach only part of the picture. A mask says how much of itself each place gets (0..1):
// a linear or a radial gradient laid on the picture, or a range of colour or of brightness picked from it. Its
// own adjustments are then added to the photo's, pixel by pixel, in the frame pass (wgsl.js `main`), so they
// cost one sum a mask and are the same at every zoom and in the export. A brush mask's weight is painted (brush.js).
//
// A mask's shape lives in the upright, uncropped picture, in units of its width (x 0..1, y 0..height/width):
// crop, straighten or turn the photo and the mask stays on what it was laid on.
import { LAYERS as SLOTS } from './brush.js';
import { tintOf } from './grade.js';
import { neutralFor } from './dcp.js';

/** How far a whole turn of a mask's Temp and Tint (±100) moves the white, in the photo's own units (dcp.js): Temp 64
 * mired, Tint 59 of the Tint dial's. Chosen so the dials feel as they did when they were stops on ProPhoto's red and
 * blue (Temp 100: red over blue by 0.7 stops; Tint 100: red and blue over green by 0.3), on the X-E5's camera matrix at
 * its own white (5036 K): the same pull, now the camera's own channels' as the photo's Temp and Tint move them. */
export const MIRED = 64, TINT = 59;
/** What a mask's Temp and Tint (−1..1) do, as stops on the camera's red, green and blue, made as the photo's own white
 * balance makes its gains (gpu.js: the camera's neutral for a Temp and Tint, `neutralFor`; the colour matrix divides by
 * it): the neutral of the white `kelvin`, `tint` against that of the white moved by the mask. @param {import('./dcp.js').Profile} profile
 * @param {number} kelvin @param {number} tint @returns {(t: number, s: number) => number[]} */
export function wbStops(profile, kelvin, tint) {
  const k0 = Math.min(15000, Math.max(2000, kelvin || 5500)), n0 = neutralFor(profile, k0, tint);
  return (t, s) => {
    const mired = Math.max(1e6 / 15000, Math.min(1e6 / 2000, 1e6 / k0 - t * MIRED));
    const n = neutralFor(profile, 1e6 / mired, Math.max(-150, Math.min(150, tint + s * TINT)));
    return n0.map((x, k) => Math.log2(Math.max(x, 1e-6) / Math.max(n[k], 1e-6)));
  };
}
/** The same where the photo's profile and white are not given (gpu.js passes none yet): linear in the two dials, the mean
 * of `wbStops` either way for the X-E5 at 5036 K: within 0.03 stop of it along either dial; with both turned far at once
 * the white's path bends (the Tint dial's direction turns with Temp), up to 0.3 stop apart at both ends. */
const STOPS = (/** @type {number} */ t, /** @type {number} */ s) => [0.32 * t + 0.268 * s, 0, -0.372 * t + 0.328 * s];

/** @typedef {{ kind: 'Linear' | 'Radial' | 'Color' | 'Luminance' | 'Brush', n: number, vals: Record<string, number>, invert: boolean,
 *   a?: number[] | null, pick?: number[] | null, strokes?: import('./brush.js').Stroke[], layer?: any, ly?: any }} Mask
 * Today's mask (one item): `a`: a linear gradient's two points (in full at the first, gone by the second), or a radial's centre and
 * radii (and its turn in radians); `pick`: the colour (two numbers) or brightness (one) a range mask was given by a tap; `strokes`:
 * what was painted. `layer`: a whole §2.2 Layer (editor/app/doc/types.js) this mask stands for: then it alone is drawn, items,
 * ops, opacity, density, feather and all (the Layers tab hands layers to the engine this way until the session is on documents). */
/** A layer as the engine draws it: opacity, invert, density (0..1), feather (0..100), its items in order (§2.2 MaskItem, with
 * a raster item's pixels at `raster.data`, r8 rows of raster.w), and its adjustments by the document's names in display units.
 * @typedef {{ opacity: number, invert: boolean, density: number, feather: number, items: any[], adjust: Record<string, any> }} Layer */
/** Layers drawn at most (§2.2), mask items at most in all and a layer, rows a layer and an item (graph/params.js LAYOUT). */
export const MOST = 16, ITEMS = 64, PER = 8, LROWS = 8, IROWS = 4;
const KIND = /** @type {Record<string, number>} */ ({ brush: 1, subject: 1, sky: 1, raster: 1, linear: 2, radial: 3, color: 4, luma: 5, all: 6 });
const OP = /** @type {Record<string, number>} */ ({ add: 0, subtract: 1, intersect: 2 });
/** Today's mask value names → the document's layer adjustments (doc/controls.js LOCAL `legacy`). */
const NAMES = /** @type {Record<string, string>} */ ({ Exposure: 'exposure', Contrast: 'contrast', Highlights: 'highlights', Shadows: 'shadows', Whites: 'whites', Blacks: 'blacks', Temp: 'temp', Tint: 'tint', Saturation: 'saturation', Hue: 'hue', Texture: 'texture', Clarity: 'clarity', Dehaze: 'dehaze', Sharpness: 'sharpness' });
const LOWER = /** @type {Record<string, string>} */ ({ Brush: 'brush', Linear: 'linear', Radial: 'radial', Color: 'color', Luminance: 'luma' });

const mul = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]));
function inverse(/** @type {number[]} */ m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C || 1e-12;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det);
}
/** The 3 × 3 from a place in the picture as shown (0..1 across and down it) to mask units (warp.js `toSensor`,
 * up to the lens). @param {ReturnType<typeof import('./warp.js').geometry>} g */
export function toMask(g) {
  const uw = g.rot % 2 ? g.H : g.W, s = g.cos;
  return mul([1 / uw, 0, 0, 0, 1 / uw, 0, 0, 0, 1], mul(Array.from(g.h), [g.ow * s, 0, g.cx - (g.ow * s) / 2, 0, g.oh * s, g.cy - (g.oh * s) / 2, 0, 0, 1]));
}
/** A point through a 3 × 3. @param {number[]} m @param {number} x @param {number} y */
export const through = (m, x, y) => { const q = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / q, (m[3] * x + m[4] * y + m[5]) / q]; };
/** Mask units back to a place in the picture as shown. @param {ReturnType<typeof import('./warp.js').geometry>} g */
export const fromMask = (g) => inverse(toMask(g));

/** A colour as the masks see it: Oklab lightness (0..1), then its colour as a share of that lightness, which stays
 * the same however bright the thing is. The same maths as the shader's `lab`. @param {number[]} c linear ProPhoto */
export function toneOf(c) {
  const q = [0.7153289 * c[0] + 0.3529082 * c[1] - 0.0682371 * c[2], 0.2743544 * c[0] + 0.6678509 * c[1] + 0.0577947 * c[2], 0.1097542 * c[0] + 0.1862089 * c[1] + 0.704037 * c[2]].map(Math.cbrt);
  const l = 0.2104543 * q[0] + 0.7936178 * q[1] - 0.004072 * q[2], a = 1.9779985 * q[0] - 2.4285922 * q[1] + 0.4505937 * q[2], b = 0.025904 * q[0] + 0.7827718 * q[1] - 0.8086758 * q[2];
  return [Math.max(0, Math.min(1, l)), a / Math.max(l, 1e-4), b / Math.max(l, 1e-4)];
}

/** The edit document's layers (§2.2) as the engine draws them: those that are on. @param {any[] | null | undefined} layers @returns {Layer[]} */
export function fromEdit(layers) {
  return (layers || []).filter((l) => l && l.on !== false && l.mask).map((l) => ({ opacity: (l.opacity ?? 100) / 100, invert: !!l.mask.invert, density: (l.mask.density ?? 100) / 100,
    feather: l.mask.feather || 0, items: l.mask.items || [], adjust: l.adjust || {} }));
}
/** Today's masks as layers of one item each, or the whole layer a mask carries (`layer`). @param {Mask[] | null | undefined} masks @returns {Layer[]} */
export function fromMasks(masks) {
  return (masks || []).flatMap((m) => {
    if (m.layer) return fromEdit([m.layer]);
    const v = m.vals || {}, adjust = /** @type {Record<string, number>} */ ({});
    for (const [k, x] of Object.entries(v)) if (NAMES[k] && typeof x === 'number') adjust[NAMES[k]] = x;
    const kind = m.ly?.kind === 'all' ? 'all' : LOWER[m.kind] || '';
    const item = { kind, op: 'add', invert: !!m.invert, amount: v.Amount ?? 100, a: m.a, pick: m.pick, strokes: m.strokes, feather: v.Feather ?? 50, range: v.Range ?? 30 };
    return [{ opacity: 1, invert: false, density: 1, feather: 0, items: [item, ...(Array.isArray(m.ly?.more) ? m.ly.more : [])], adjust }];
  });
}
/** The painted and frozen masks the layers read, in the order their items take texture layers (brush.js `sync`). @param {Layer[]} layers */
export const paints = (layers) => layers.slice(0, MOST).flatMap((l) => l.items.slice(0, PER).filter((it) => KIND[it.kind] === 1));

/** The layers into the frame's settings: the 3 × 3 to mask units, how many there are, the one shown and the stops range
 * masks read at (`mh`, `mi`), then each layer's rows and its items' (`ly`, `it`: graph/params.js LAYOUT). A legacy mask's
 * rows hold the very numbers its seven rows held before, so it draws as it did, bit for bit.
 * @param {Float32Array} f the whole block @param {Layer[]} layers @param {ReturnType<typeof import('./warp.js').geometry>} g
 * @param {number} show the layer to show (−1: none) @param {number} base the stops the range masks read brightness at
 * @param {(t: number, s: number) => number[]} [stops] what Temp and Tint do to the camera's channels (`wbStops` for the photo's profile and white) */
export function layerRows(f, layers, g, show, base, stops = STOPS) {
  if (!layers.length) return;
  const h = toMask(g), live = layers.slice(0, MOST);
  let items = 0, painted = 0;   // items so far; painted ones so far: each has the next texture layer (brush.js), while there are layers
  f.set([h[0], h[1], h[2], 0, h[3], h[4], h[5], 0, h[6], h[7], h[8], 0, live.length, show + 1, base, 0], 668);
  live.forEach((L, k) => {
    const its = L.items.slice(0, Math.min(PER, ITEMS - items)), o = 1036 + k * LROWS * 4;
    its.forEach((m, j) => {
      const f0 = (m.feather ?? 50) / 100, range = (m.range ?? 30) / 100, a = m.a, p = m.pick, at = 1548 + (items + j) * IROWS * 4;
      let kind = KIND[m.kind] || 0, slot = 0, s = [0, 0, 0, 0], e = [0, 0, 0, 0];
      if (kind === 1) { if (painted < SLOTS) slot = painted; else kind = 0; painted++; }
      else if (kind === 2 && a) s = a.slice(0, 4), e = [f0, 0, 0, 0];
      else if (kind === 3 && a) s = a.slice(0, 4), e = a[4] ? [Math.cos(a[4]), Math.sin(a[4]), f0, 0] : [1, 0, f0, 0];
      else if (kind === 4 && p) s = [p[0], p[1], 0.01 + 0.3 * range * range, f0];   // colours sit close together in these units: the dial's low end is fine
      else if (kind === 5 && p) s = [p[0], 0.03 + 0.5 * range, f0, 0];
      else if (kind !== 6) kind = 0;
      f.set([kind, OP[m.op] || 0, m.invert ? 1 : 0, (m.amount ?? 100) / 100, ...s, ...e, slot, 0, 0, 0], at);
    });
    const v = (/** @type {string} */ n) => L.adjust[n] || 0, temp = v('temp') / 100, tint = v('tint') / 100, wb = temp || tint ? stops(temp, tint) : [0, 0, 0];
    const tint2 = L.adjust.grade ? tintOf(L.adjust.grade.h || 0, L.adjust.grade.s || 0) : [0, 0];
    f.set([items, its.length, L.opacity, L.invert ? 1 : 0, L.density, (L.feather || 0) / 100 * 0.05, 0, 0,
      v('exposure'), (v('contrast') / 100) * 0.6, v('highlights') / 100, v('shadows') / 100,
      v('whites') / 100, v('blacks') / 100, v('saturation') / 100, (v('hue') / 100) * Math.PI,
      wb[0], wb[1], wb[2], 0,
      v('clarity') / 100, v('texture') / 100, v('dehaze') / 100, v('sharpness') / 100,
      v('vibrance') / 100, tint2[0], tint2[1], v('noise') / 100], o);
    items += its.length;
  });
}

export { LOCAL } from './graph/wgsl/layers.js';
