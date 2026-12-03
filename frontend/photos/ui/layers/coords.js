// @ts-check
// The coordinate spaces the Layers, Retouch and Crop tabs work in (EDITOR-ARCHITECTURE.md §0.2), and every transform
// between them, both ways. Pure maths: no DOM, no engine state, so Node tests prove each round trip and that it is the
// engine's own (engine/warp.js `geometry`, engine/local.js `toMask`).
//
//   sensor   the raw mosaic's pixels (7725 × 5151 on the X-E5), before the quarter turns of its orientation;
//   upright  the picture turned upright, uncropped, in sensor-sized pixels (uw × uh);
//   mask     the upright picture in units of its width: x 0..1, y 0..uh/uw. Layers, strokes and spots live here, so a
//            crop, a turn, a straighten or the decoder's size never moves them;
//   box      the upright picture turned by the crop's quarter turns (bw × bh), where the crop's rect is a share;
//   shown    the developed (cropped) picture, 0..1 across and down: what the viewer shows and `toPicture` gives;
//   picture  the developed picture in its own pixels at level 0 (ow × oh);
//   client   the page's CSS pixels, through the viewer's rectangle for the shown picture.
//
// The lens's own distortion (lens.js) lies between upright and sensor and is the engine's alone: masks and spots are
// laid on the upright picture, so it never enters here (engine/heal.js applies it when it places a spot).
import { crop as C } from './engine.js';
const { frame, isNone } = C;

/** @typedef {import('./engine.js').Crop} Crop */
/** @typedef {{ left: number, top: number, width: number, height: number }} Rect */

export const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
/** 3 × 3 product. @param {number[]} a @param {number[]} b */
export const mul = (a, b) => [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]));
/** 3 × 3 inverse. @param {number[]} m */
export function inverse(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C || 1e-12;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det);
}
/** A point through a 3 × 3 (homogeneous). @param {number[]} m @param {number} x @param {number} y @returns {[number, number]} */
export const through = (m, x, y) => { const q = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / q, (m[3] * x + m[4] * y + m[5]) / q]; };

/** The crop as the engine lays it out (warp.js `geometry`, the part the masks read): the developed picture's size in
 * whole editing-copy pixels (`cell` sensor pixels each: 3 for a RAF's copy, 0 to leave unrounded), the enlargement, the
 * frame's centre in the upright picture, and the 3 × 3 from box to upright picture.
 * @param {Crop | null | undefined} crop @param {number} uw @param {number} uh @param {number} [cell] */
export function layout(crop, uw, uh, cell = 3) {
  if (!crop || isNone(crop)) return { ow: uw, oh: uh, mag: 1, cx: uw / 2, cy: uh / 2, h: IDENTITY, bw: uw, bh: uh, rect: { x: 0, y: 0, w: uw, h: uh } };
  const c = frame(crop, uw, uh), whole = (/** @type {number} */ v) => (cell ? Math.max(8 * cell, Math.round(v / cell) * cell) : v);
  return { ow: whole(c.ow), oh: whole(c.oh), mag: c.mag, cx: c.rect.x + c.rect.w / 2, cy: c.rect.y + c.rect.h / 2, h: c.h, bw: c.bw, bh: c.bh, rect: c.rect };
}
/** The 3 × 3 from shown (0..1) to mask units: engine/local.js `toMask` for the same layout.
 * @param {ReturnType<typeof layout>} L @param {number} uw */
export const shownToMaskM = (L, uw) => mul([1 / uw, 0, 0, 0, 1 / uw, 0, 0, 0, 1], mul(L.h, [L.ow * L.mag, 0, L.cx - (L.ow * L.mag) / 2, 0, L.oh * L.mag, L.cy - (L.oh * L.mag) / 2, 0, 0, 1]));

/** The transforms of one photo under one crop. `uw × uh` is the upright picture in sensor pixels (decoder-size free:
 * a fitted copy a third the size gives the same mask units, `cell` says how its pixels round the output).
 * @param {Crop | null | undefined} crop @param {number} uw @param {number} uh @param {number} [cell] */
export function space(crop, uw, uh, cell = 3) {
  const L = layout(crop, uw, uh, cell), toM = shownToMaskM(L, uw), fromM = inverse(toM), boxToPic = L.h, picToBox = inverse(L.h);
  return {
    L, uw, uh, out: [L.ow, L.oh],
    /** shown (u, v) → mask units */ toMask: (/** @type {number} */ u, /** @type {number} */ v) => through(toM, u, v),
    /** mask units → shown */ toShown: (/** @type {number} */ x, /** @type {number} */ y) => through(fromM, x, y),
    /** picture pixels → shown */ picToShown: (/** @type {number} */ px, /** @type {number} */ py) => /** @type {[number, number]} */ ([px / L.ow, py / L.oh]),
    /** shown → picture pixels */ shownToPic: (/** @type {number} */ u, /** @type {number} */ v) => /** @type {[number, number]} */ ([u * L.ow, v * L.oh]),
    /** mask units → box (the crop's own space, in upright pixels turned) */ maskToBox: (/** @type {number} */ x, /** @type {number} */ y) => through(picToBox, x * uw, y * uw),
    /** box → mask units */ boxToMask: (/** @type {number} */ bx, /** @type {number} */ by) => { const p = through(boxToPic, bx, by); return /** @type {[number, number]} */ ([p[0] / uw, p[1] / uw]); },
    /** a length on the shown picture (a share of its width) at (u, v) as mask units, measured across */
    lengthToMask: (/** @type {number} */ u, /** @type {number} */ v, /** @type {number} */ du) => { const a = through(toM, u, v), b = through(toM, u + du, v); return Math.hypot(b[0] - a[0], b[1] - a[1]); },
    /** a length in mask units at (x, y) as a share of the shown picture's width (measured on the picture: down counts in its height) */
    lengthToShown: (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ r) => { const a = through(fromM, x, y), b = through(fromM, x + r, y); return Math.hypot(b[0] - a[0], ((b[1] - a[1]) * L.oh) / L.ow); },
  };
}

/** Client pixels → shown, through the viewer's rectangle for the shown picture. @param {Rect} r @param {number} x @param {number} y */
export const clientToShown = (r, x, y) => /** @type {[number, number]} */ ([(x - r.left) / r.width, (y - r.top) / r.height]);
/** Shown → client pixels. @param {Rect} r @param {number} u @param {number} v */
export const shownToClient = (r, u, v) => /** @type {[number, number]} */ ([r.left + u * r.width, r.top + v * r.height]);

/** The sensor's quarter turns for a decoder orientation ('Rotate90' …; warp.js ROT). @param {string} [orientation] */
export const turnsOf = (orientation) => ({ Rotate90: 1, Rotate180: 2, Rotate270: 3 })[/** @type {'Rotate90'} */ (orientation)] || 0;
/** Upright pixels → sensor pixels, without the lens (warp.js `fromUpright` before its lens table).
 * @param {number} rot @param {number} W @param {number} H the sensor's size @param {number} ux @param {number} uy */
export const uprightToSensor = (rot, W, H, ux, uy) => /** @type {[number, number]} */ ([[ux, uy], [uy, H - ux], [W - ux, H - uy], [W - uy, ux]][rot & 3]);
/** Sensor pixels → upright pixels, the inverse. @param {number} rot @param {number} W @param {number} H @param {number} sx @param {number} sy */
export const sensorToUpright = (rot, W, H, sx, sy) => /** @type {[number, number]} */ ([[sx, sy], [H - sy, sx], [W - sx, H - sy], [sy, W - sx]][rot & 3]);
/** The upright size of a sensor of W × H under `rot` quarter turns. @param {number} rot @param {number} W @param {number} H */
export const uprightSize = (rot, W, H) => /** @type {[number, number]} */ (rot % 2 ? [H, W] : [W, H]);
