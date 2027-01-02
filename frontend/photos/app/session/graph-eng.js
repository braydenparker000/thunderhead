// @ts-check
// The open photo's services when the render graph draws it (docs/design/EDITOR-ARCHITECTURE.md §9.1: the default): what
// the boards ask of `session.eng` (masks' and the heal's coordinates, a range mask's tone, Auto, auto white, the white
// eyedropper, the shot's own white, the picture's size, a snapshot and a histogram of the fitted frame), answered from
// the graph photo (its meta, its editing copy, its colour for an edit and its own requests) by the same maths the classic
// engine (engine/gpu.js) uses, with no classic engine made. `edit()` is the edit as shown (the Crop board's uncropped,
// "as shot" held); `pick(edit)` the profile, look table and .cube it names (graph/colour.js `Pick`).
import { through, toMask, fromMask, toneOf } from '/lab/engine/local.js';
import { toSensor } from '/lab/engine/warp.js';
import { neutralAt } from '/lab/engine/white.js';
import { autoTone } from '/lab/engine/auto.js';
import { autoWhite, samples } from '/lab/engine/autowhite.js';
import { findSource } from '/lab/engine/heal.js';
import { cropFor, cropFull } from '/lab/engine/patch.js';
import { whiteOf } from '/lab/engine/dcp.js';
import { fallbackOf } from '/lab/engine/graph/colour.js';
import { fitted, geoOf } from '/lab/engine/graph/nodes/develop.js';

const SRGB8 = { space: /** @type {'srgb'} */ ('srgb'), depth: /** @type {8} */ (8), dither: true };
/** @param {Record<string, any>} meta */
const asShotOf = (meta) => { const w = meta.wb; return w?.[0] > 0 && w?.[1] > 0 && w?.[2] > 0 ? [w[1] / w[0], 1, w[1] / w[2]] : [0.5, 1, 0.6]; };

/** An ImageData of a graph result's 8-bit words. @param {any} r */
export const imageOf = (r) => new ImageData(new Uint8ClampedArray(r.words.buffer, r.words.byteOffset, r.words.byteLength).slice(), r.rect.w, r.rect.h);

/** The fitted frame of an edit as the classic engine's own canvas has it (L1: the editing copy's pixels).
 * @param {any} photo @param {any} edit @param {number} [level]
 * @param {{ tier?: 'draft' | 'preview' | 'full' | 'best', priority?: number, owner?: string, generation?: number, light?: boolean, aids?: any }} [opts] */
export async function fittedOf(photo, edit, level = 1, opts = {}) {
  const r = await photo.render({
    edit, region: 'all', level, tier: opts.tier || 'full', purpose: opts.owner === 'tile' ? 'look' : 'view',
    output: SRGB8, owner: opts.owner || 'session',
    ...(opts.generation != null ? { generation: opts.generation } : {}),
    ...(opts.priority != null ? { priority: opts.priority } : {}),
    ...(opts.light ? { light: true } : {}),
    ...(opts.aids ? { aids: opts.aids } : {}),
  });
  return imageOf(r);
}
/** R, G, B counts of a frame and its clipping, as gpu-aux.js `histogram` gives them. @param {ImageData} im */
export function binsOf(im) {
  const r = new Float64Array(256), g = new Float64Array(256), b = new Float64Array(256), d = im.data;
  let lo = 0, hi = 0;
  for (let i = 0; i < d.length; i += 4) { r[d[i]]++; g[d[i + 1]]++; b[d[i + 2]]++; if (d[i] === 0 || d[i + 1] === 0 || d[i + 2] === 0) lo++; if (d[i] === 255 || d[i + 1] === 255 || d[i + 2] === 255) hi++; }
  return { r, g, b, lo, hi, all: Math.max(1, d.length / 4) };
}

/** The services on a graph photo. @param {any} photo a PhotoGraph @param {() => any} edit @param {(edit: any) => any} pick */
export function graphEngine(photo, edit, pick) {
  const meta = photo.meta;
  const copy = () => /** @type {{ proxy: Uint16Array, width: number, height: number }} */ (meta.copy);
  const img = () => ({ ...copy(), meta });
  const cell = () => meta.fullWidth / copy().width;
  const geo = () => geoOf(meta, edit());
  /** @returns {[number, number]} */
  const size = () => /** @type {[number, number]} */ (fitted(meta, geo()));
  const prof = () => /** @type {any} */ (pick(edit())?.profile || fallbackOf(meta));
  const colour = () => meta.colour(edit());
  let histGen = 0, histEdit = /** @type {any} */ (null), histP = /** @type {Promise<ReturnType<typeof binsOf>> | null} */ (null);
  return {
    graph: true, photo,
    /** The picture's size in editing-copy pixels under the edit's geometry (gpu.js `size`). @returns {[number, number]} */
    size: () => size(),
    shotWhite: () => whiteOf(prof(), asShotOf(meta)),
    /** @param {number} u @param {number} v */
    whiteAt(u, v) {
      const g = geo(), [ow, oh] = size(), c = cell(), { width: w, height: h } = copy();
      const X = Math.min(ow - 1, Math.max(0, Math.floor(u * ow))), Y = Math.min(oh - 1, Math.max(0, Math.floor(v * oh)));
      const [sx, sy] = toSensor(g, (X + 0.5) * c, (Y + 0.5) * c), x = Math.min(w - 1, Math.max(0, Math.floor(sx / c))), y = Math.min(h - 1, Math.max(0, Math.floor(sy / c)));
      const n = neutralAt(/** @type {any} */ (img()), x, y);
      return n && whiteOf(prof(), n);
    },
    /** @param {number} u @param {number} v */ maskPoint: (u, v) => through(toMask(geo()), u, v),
    /** @param {number} x @param {number} y */ shownPoint: (x, y) => through(fromMask(geo()), x, y),
    /** @param {number} u @param {number} v @param {number} base */
    toneAt(u, v, base) {
      const g = geo(), [ow, oh] = size(), c = cell(), { width: w, height: h, proxy: d } = copy(), st = colour().state;
      const [sx, sy] = toSensor(g, u * ow * c, v * oh * c), x0 = Math.round(sx / c), y0 = Math.round(sy / c), s = [0, 0, 0]; let got = 0;
      for (let y = Math.max(0, y0 - 5); y <= Math.min(h - 1, y0 + 5); y++) for (let x = Math.max(0, x0 - 5); x <= Math.min(w - 1, x0 + 5); x++) { const i = (y * w + x) * 4; s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; got++; }
      if (!got) return null;
      const k = 2 ** (base + st.u.offset) / 65535 / got, m = st.m;
      return toneOf([0, 3, 6].map((o) => Math.max(0, m[o] * s[0] + m[o + 1] * s[1] + m[o + 2] * s[2]) * k));
    },
    /** @param {{ x: number, y: number, r: number }} s @param {boolean} [wide] */
    healSource: (s, wide) => findSource(s, geo(), /** @type {any} */ (img()), wide),
    /** Remove's region with what surrounds it: at full resolution where `read` (full.js `crop`) is given and it fits
     * (patch.js `cropFull`), else on the editing copy (`cropFor`). @param {any} reg @param {any} [read] */
    removeCrop: async (reg, read) => (await cropFull(reg, geo(), read).catch(() => null)) || cropFor(reg, geo(), /** @type {any} */ (img())),
    /** @param {number} ev */ auto: (ev) => { const st = colour().state; return autoTone(/** @type {any} */ (img()), st.m, ev + st.u.offset); },
    autoWb: () => autoWhite(samples(/** @type {any} */ (img())), asShotOf(meta), prof()),
    /** The fitted frame as drawn (the edit shown). */ snapshot: () => fittedOf(photo, edit()),
    /** Its histogram (a quarter-size frame: shared per edit and cancelled when superseded). */
    histogram() {
      const e = edit();
      if (histP && histEdit === e) return histP;
      const g = ++histGen;
      photo.cancel?.('hist', g);
      histEdit = e;
      const p = fittedOf(photo, e, 2, { owner: 'hist', generation: g, priority: 20 }).then(binsOf);
      p.catch(() => { if (histP === p) { histP = null; histEdit = null; } });
      histP = p;
      return p;
    },
    dispose() { photo.cancel?.('hist', ++histGen); histP = null; histEdit = null; },
  };
}
