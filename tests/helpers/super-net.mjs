// @ts-check
// Made-up Supercell networks for the tests (its trained weights are private), and the whole network again in plain
// JavaScript, written from what training does (PyTorch's layers), to hold the GPU's passes against.
import { layersOf, toHalf, fromHalf, weightsOf } from '../../frontend/lab/engine/net-super.js';
import { BEND, XTRANS } from '../../frontend/lab/engine/net-super-wgsl.js';

/** @typedef {{ c: number[], down: number[], mid: number, up: number[], bend?: number, anchor?: number, lastBend?: number, keep?: number, detail?: number }} Kind */

/** A network's file (net-super.js says how it is laid). @param {Kind} s @param {(at: number) => number} w each number by its place (its other end's, with `detail`, after its own) @param {Record<string, any>} [head] */
export function superFile(s, w, head = {}) {
  const { params } = layersOf(s), all = params * (s.detail ? 2 : 1), h = new TextEncoder().encode(JSON.stringify({ format: 'thunderhead-supercell', name: 'Supercell', ...s, params, ...head }));
  const from = Math.ceil((8 + h.length) / 16) * 16, out = new ArrayBuffer(from + all * 2), v = new DataView(out);
  v.setUint32(0, 0x4e534854, true); v.setUint32(4, h.length, true); new Uint8Array(out).fill(32, 8, from); new Uint8Array(out, 8).set(h);
  const n = new Uint16Array(out, from); for (let i = 0; i < all; i++) n[i] = toHalf(w(i));
  return out;
}
/** Numbers of a fair size for each layer, the same every time. @param {Kind} s @param {number} [seed] */
export function madeUp(s, seed = 7) {
  let r = seed >>> 0; const rnd = () => { r = (Math.imul(1664525, r) + 1013904223) >>> 0; return r / 2 ** 32 * 2 - 1; };
  const { layers, params } = layersOf(s), out = new Float32Array(params);
  for (const l of layers) { const n = weightsOf(l), k = l.kind === 'keep' ? 0.3 : (l.kind === 'block' ? 0.6 : 1.6) / Math.sqrt(n / l.co); for (let i = 0; i < n; i++) out[l.at + i] = rnd() * k; for (let i = 0; i < (l.kind === 'keep' ? l.ci : l.co); i++) out[l.at + n + i] = rnd() * (l.kind === 'keep' ? 1 : 0.05); }
  return out;
}
/** A network that gives back, for red, green and blue alike, what the sensor measured at each site: grey in, the same grey out. @param {Kind} s */
export function greyNet(s) {
  const { layers, params } = layersOf(s), out = new Float32Array(params), put = (/** @type {any} */ l, /** @type {number} */ o, /** @type {number} */ i) => { out[l.at + (o * l.ci + i) * 9 + 4] = 1; };
  for (let i = 0; i < 16; i++) put(layers[0], i, i);   // (the sites' own channels: net-super-wgsl.js `prepCode`)
  const end = layers[layers.length - 1], from = [[0], [1], [2, 3], [4], [5], [6, 7], [8, 9], [10, 11], [12]];
  for (let c = 0; c < 3; c++) from.forEach((list, site) => { for (const i of list) put(end, c * 9 + site, i); });
  return out;
}

const leaky = (/** @type {number} */ v) => (v > 0 ? v : 0.1 * v);
/** @typedef {{ n: number, h: number, w: number, d: Float64Array }} Pic */
/** @param {Pic} x @param {ArrayLike<number>} W @param {number} at @param {number} co @param {boolean} bent @returns {Pic} */
function conv(x, W, at, co, bent) {
  const { n: ci, h, w } = x, o = new Float64Array(co * h * w), b = at + ci * co * 9;
  for (let c = 0; c < co; c++) for (let y = 0; y < h; y++) for (let u = 0; u < w; u++) {
    let s = W[b + c];
    for (let i = 0; i < ci; i++) for (let k = 0; k < 9; k++) { const yy = y + Math.floor(k / 3) - 1, xx = u + (k % 3) - 1; if (yy >= 0 && xx >= 0 && yy < h && xx < w) { const v = x.d[(i * h + yy) * w + xx]; s += W[at + (c * ci + i) * 9 + k] * (bent ? leaky(v) : v); } }
    o[(c * h + y) * w + u] = s;
  }
  return { n: co, h, w, d: o };
}
/** PixelShuffle: every r × r channels become one of a picture r times as large. @param {Pic} x @param {number} r @returns {Pic} */
function shuffle(x, r) {
  const n = x.n / (r * r), h = x.h * r, w = x.w * r, d = new Float64Array(n * h * w);
  for (let c = 0; c < n; c++) for (let y = 0; y < h; y++) for (let u = 0; u < w; u++) d[(c * h + y) * w + u] = x.d[((c * r * r + (y % r) * r + (u % r)) * x.h + Math.floor(y / r)) * x.w + Math.floor(u / r)];
  return { n, h, w, d };
}
const add = (/** @type {Pic} */ a, /** @type {Pic} */ b) => ({ ...a, d: a.d.map((v, i) => v + b.d[i]) });

/** The network's answer (red, then green, then blue, W × H each) for a window filled W × H. @param {Kind} s @param {ArrayLike<number>} weights
 * @param {{ mos: ArrayLike<number>, sig: ArrayLike<number>, clp: ArrayLike<number> }} io @param {number} W @param {number} H
 * @param {{ to: ArrayLike<number>, by: number }} [mix] its other end and the strength of it */
export function reference(s, weights, io, W, H, mix) {
  const { layers } = layersOf(s), near = (/** @type {number} */ v) => fromHalf(toHalf(v)), q = Float64Array.from(weights, (v, i) => (mix ? near(v) + mix.by * (near(mix.to[i]) - near(v)) : near(v))), m = 3 * 2 ** (s.c.length - 1) * 2, w3 = Math.ceil(W / m) * m / 3, h3 = Math.ceil(H / m) * m / 3;
  const wrap = (/** @type {number} */ i, /** @type {number} */ n) => (i < n ? i : n - 6 + ((i - n) % 6)), d = new Float64Array(32 * h3 * w3);
  for (let y = 0; y < h3; y++) for (let x = 0; x < w3; x++) {
    const M = [], S = [], C = [], odd = (x ^ y) & 1, even = 1 - odd;
    for (let k = 0; k < 9; k++) {
      const p = wrap(y * 3 + Math.floor(k / 3), H) * W + wrap(x * 3 + (k % 3), W), v = io.mos[p], l = Math.max(v, 0);
      M.push(s.bend ? v / Math.sqrt(Math.abs(v) + BEND) : v); S.push(s.bend ? io.sig[p] * (0.5 * l + BEND) / (l + BEND) ** 1.5 : io.sig[p]); C.push(io.clp[p]);
    }
    [M[0], M[1], M[2] * even, M[2] * odd, M[3], M[4], M[5] * odd, M[5] * even, M[6] * odd, M[6] * even, M[7] * even, M[7] * odd, M[8], odd, ...S, ...C].forEach((v, c) => { d[(c * h3 + y) * w3 + x] = v; });
  }
  let x = /** @type {Pic} */ ({ n: 32, h: h3, w: w3, d }); const kept = /** @type {Pic[]} */ ([]);
  for (const l of layers) {
    if (l.kind === 'keep') continue;   // (below: at the picture's own size)
    if (l.kind === 'start') x = conv(x, q, l.at, l.co, false);
    else if (l.kind === 'block') x = add(conv(x, q, l.at, l.co, true), x);
    else if (l.kind === 'unfold') { const u = shuffle(conv(x, q, l.at, l.co, true), 2); x = add(u, /** @type {Pic} */ (kept.pop())); }
    else if (l.kind === 'end') x = conv(x, q, l.at, l.co, !!s.lastBend);
    else {   // PixelUnshuffle(2), then the 1 × 1 layer
      kept.push(x); const h = x.h / 2, w = x.w / 2, o = new Float64Array(l.co * h * w);
      for (let c = 0; c < l.co; c++) for (let y = 0; y < h; y++) for (let u = 0; u < w; u++) { let t = q[l.at + l.ci * l.co + c]; for (let i = 0; i < l.ci; i++) t += q[l.at + c * l.ci + i] * leaky(x.d[((i >> 2) * x.h + y * 2 + ((i >> 1) & 1)) * x.w + u * 2 + (i & 1)]); o[(c * h + y) * w + u] = t; }
      x = { n: l.co, h, w, d: o };
    }
  }
  const p = shuffle(x, 3), out = new Float32Array(3 * W * H), J = s.keep || 0;
  if (J) {   // what was measured less what the network says there, through its gates, from the 5 × 5 round about
    const l = layers[layers.length - 1], n = p.h * p.w, R = new Float64Array(J * n), own = p.d.slice(0, 3 * n);
    for (let y = 0; y < p.h; y++) for (let u = 0; u < p.w; u++) {
      const i = y * p.w + u, at = wrap(y, H) * W + wrap(u, W), v = io.mos[at], r = ((s.bend ? v / Math.sqrt(Math.abs(v) + BEND) : v) - own[XTRANS[(y % 6) * 6 + (u % 6)] * n + i]) * (1 - io.clp[at]);
      for (let j = 0; j < J; j++) R[j * n + i] = r / (1 + Math.exp(-(p.d[(3 + j) * n + i] + q[l.at + weightsOf(l) + j])));
    }
    for (let c = 0; c < 3; c++) for (let y = 0; y < p.h; y++) for (let u = 0; u < p.w; u++) for (let j = 0; j < J; j++) for (let k = 0; k < 25; k++) {
      const yy = y + Math.floor(k / 5) - 2, xx = u + (k % 5) - 2;
      if (yy >= 0 && xx >= 0 && yy < p.h && xx < p.w) p.d[(c * p.h + y) * p.w + u] += q[l.at + ((((y % 6) * 6 + (u % 6)) * 3 + c) * J + j) * 25 + k] * R[(j * p.h + yy) * p.w + xx];
    }
  }
  for (let c = 0; c < 3; c++) for (let y = 0; y < H; y++) for (let u = 0; u < W; u++) { const v = p.d[(c * p.h + y) * p.w + u]; out[(c * H + y) * W + u] = s.bend ? 0.5 * v * (Math.abs(v) + Math.sqrt(v * v + 4 * BEND)) : v; }
  return out;
}
/** A window as the sensor would give it: light and dark, a few sites under black, some burnt out. @param {number} W @param {number} H */
export function madeWindow(W, H) {
  const mos = new Float32Array(W * H), sig = new Float32Array(W * H), clp = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, v = 0.45 * (x / W) ** 2 * (1 + Math.sin(x * 0.7 + y * 1.3)) + (x > W * 0.8 && y < H * 0.2 ? 0.6 : 0) - ((x * 7 + y * 13) % 29 === 0 ? 0.004 : 0);
    mos[i] = Math.min(v, 1); sig[i] = Math.sqrt(Math.max(v, 0) * 2e-4 + 1e-6); clp[i] = v > 0.95 ? 1 : 0;
  }
  return { mos, sig, clp };
}
