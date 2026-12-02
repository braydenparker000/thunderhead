// @ts-check
// Before and after a segmentation network, plain maths with no GPU (so the unit tests run it as the worker does): the
// picture resampled to the network's input and normalised as the network was trained; the network's coarse answer
// taken to the photo's own size with an edge-aware guided filter (He, Sun and Tang, "Guided image filtering", and its
// fast form: the linear coefficients worked out at a working size, then applied at full size), so the mask follows
// the photo's own edges (hair, a skyline, a tree line) rather than the network's 320-pixel blur; and the result as
// bytes. Everything here is deterministic: the same picture gives the same mask, bit for bit.

/** @typedef {{ width: number, height: number, data: Uint8ClampedArray | Uint8Array }} Picture RGBA, as ImageData */

/** Resamples `n` channels of a planar picture from (w, h) to (W, H): the mean of what each output pixel covers when
 * shrinking, bilinear (pixel centres) when enlarging, separably. @param {Float32Array} src @param {number} n @param {number} w
 * @param {number} h @param {number} W @param {number} H */
export function resample(src, n, w, h, W, H) {
  const taps = (/** @type {number} */ inN, /** @type {number} */ outN) => Array.from({ length: outN }, (_, o) => {
    const s = inN / outN;
    if (s <= 1) { const c = Math.max(0, Math.min(inN - 1, (o + 0.5) * s - 0.5)), i0 = Math.floor(c), i1 = Math.min(inN - 1, i0 + 1), t = c - i0; return [[i0, 1 - t], [i1, t]]; }
    const a = o * s, b = (o + 1) * s, out = /** @type {number[][]} */ ([]);
    for (let i = Math.floor(a); i < Math.min(inN, Math.ceil(b)); i++) out.push([i, (Math.min(b, i + 1) - Math.max(a, i)) / s]);
    return out;
  });
  const tx = taps(w, W), ty = taps(h, H), mid = new Float32Array(n * h * W), out = new Float32Array(n * H * W);
  for (let c = 0; c < n; c++) for (let y = 0; y < h; y++) { const r = (c * h + y) * w, o = (c * h + y) * W; for (let x = 0; x < W; x++) { let v = 0; for (const [i, k] of tx[x]) v += src[r + i] * k; mid[o + x] = v; } }
  for (let c = 0; c < n; c++) for (let y = 0; y < H; y++) { const o = (c * H + y) * W; for (const [i, k] of ty[y]) { const r = (c * h + i) * W; for (let x = 0; x < W; x++) out[o + x] += mid[r + x] * k; } }
  return out;
}
/** An RGBA picture as three planes of 0..255. @param {Picture} p */
export function planes(p) {
  const n = p.width * p.height, out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) { out[i] = p.data[i * 4]; out[n + i] = p.data[i * 4 + 1]; out[2 * n + i] = p.data[i * 4 + 2]; }
  return out;
}
/** U²-Netp's input: the picture over its brightest value, less ImageNet's means over its deviations (as U²-Net was
 * trained and rembg feeds it). @param {Float32Array} rgb three planes of 0..255 */
export function u2Input(rgb) {
  let max = 0; for (const v of rgb) max = Math.max(max, v);
  const n = rgb.length / 3, out = new Float32Array(rgb.length), mean = [0.485, 0.456, 0.406], sd = [0.229, 0.224, 0.225], k = max > 0 ? 1 / max : 0;
  for (let c = 0; c < 3; c++) for (let i = 0; i < n; i++) out[c * n + i] = (rgb[c * n + i] * k - mean[c]) / sd[c];
  return out;
}
/** The sky network's input: what its int8 input means for 0..255, (p − 127) / 127.5. @param {Float32Array} rgb */
export const deeplabInput = (rgb) => rgb.map((v) => (v - 127) / 127.5);
/** One class's probability from scores (classes × n, channels first). @param {Float32Array} s @param {number} classes @param {number} k */
export function softmaxOf(s, classes, k) {
  const n = s.length / classes, out = new Float32Array(n);
  for (let i = 0; i < n; i++) { let m = -Infinity; for (let c = 0; c < classes; c++) m = Math.max(m, s[c * n + i]); let sum = 0; for (let c = 0; c < classes; c++) sum += Math.exp(s[c * n + i] - m); out[i] = Math.exp(s[k * n + i] - m) / sum; }
  return out;
}
/** Scaled to 0..1 by its own least and most (U²-Net's map, as its authors normalise it). @param {Float32Array} m */
export function stretch(m) { let lo = Infinity, hi = -Infinity; for (const v of m) { lo = Math.min(lo, v); hi = Math.max(hi, v); } const k = hi > lo ? 1 / (hi - lo) : 0; return m.map((v) => (v - lo) * k); }

/** The size a mask is made at: the picture's own, no more than `long` on its longer side. @param {number} w @param {number} h @param {number} [long] */
export function maskSize(w, h, long = 2048) { const s = Math.min(1, long / Math.max(w, h)); return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))]; }
/** The picture's lightness (Rec. 709 weights on its values, 0..1) at (W, H). @param {Picture} p @param {number} W @param {number} H */
export function lightness(p, W, H) {
  const n = p.width * p.height, y = new Float32Array(n);
  for (let i = 0; i < n; i++) y[i] = (0.2126 * p.data[i * 4] + 0.7152 * p.data[i * 4 + 1] + 0.0722 * p.data[i * 4 + 2]) / 255;
  return W === p.width && H === p.height ? y : resample(y, 1, p.width, p.height, W, H);
}
/** A box mean of radius r (a (2r + 1)² window, clipped at the edges) by running sums. @param {Float32Array} a @param {number} w @param {number} h @param {number} r */
export function box(a, w, h, r) {
  const mid = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { let s = 0; const o = y * w; for (let x = 0; x < Math.min(w, r); x++) s += a[o + x];
    for (let x = 0; x < w; x++) { if (x + r < w) s += a[o + x + r]; if (x - r - 1 >= 0) s -= a[o + x - r - 1]; mid[o + x] = s / (Math.min(w - 1, x + r) - Math.max(0, x - r) + 1); } }
  for (let x = 0; x < w; x++) { let s = 0; for (let y = 0; y < Math.min(h, r); y++) s += mid[y * w + x];
    for (let y = 0; y < h; y++) { if (y + r < h) s += mid[(y + r) * w + x]; if (y - r - 1 >= 0) s -= mid[(y - r - 1) * w + x]; out[y * w + x] = s / (Math.min(h - 1, y + r) - Math.max(0, y - r) + 1); } }
  return out;
}
/** The network's map `m` (mw × mh, 0..1) at the guide's size (W × H), its edges taken from the guide `I` (0..1) by a fast
 * guided filter: the coefficients a, b worked out at a working size (`work` on the longer side) over windows of radius
 * `r` there, then laid over the full-size guide. `eps` is how strong an edge must be to be followed.
 * @param {Float32Array} I @param {number} W @param {number} H @param {Float32Array} m @param {number} mw @param {number} mh
 * @param {{ r?: number, eps?: number, work?: number }} [o] */
export function guided(I, W, H, m, mw, mh, o = {}) {
  const r = o.r ?? 6, eps = o.eps ?? 1e-3, s = Math.min(1, (o.work ?? 640) / Math.max(W, H)), w = Math.max(1, Math.round(W * s)), h = Math.max(1, Math.round(H * s));
  const i = resample(I, 1, W, H, w, h), p = resample(m, 1, mw, mh, w, h), n = w * h, ip = new Float32Array(n), ii = new Float32Array(n);
  for (let k = 0; k < n; k++) { ip[k] = i[k] * p[k]; ii[k] = i[k] * i[k]; }
  const mi = box(i, w, h, r), mp = box(p, w, h, r), mip = box(ip, w, h, r), mii = box(ii, w, h, r), a = new Float32Array(n), b = new Float32Array(n);
  for (let k = 0; k < n; k++) { const v = mii[k] - mi[k] * mi[k], c = mip[k] - mi[k] * mp[k]; a[k] = c / (v + eps); b[k] = mp[k] - a[k] * mi[k]; }
  const A = resample(box(a, w, h, r), 1, w, h, W, H), B = resample(box(b, w, h, r), 1, w, h, W, H), q = new Float32Array(W * H);
  for (let k = 0; k < q.length; k++) q[k] = Math.min(1, Math.max(0, A[k] * I[k] + B[k]));
  return q;
}
/** A mask as bytes, 0..255. @param {Float32Array} q */
export const bytes = (q) => { const out = new Uint8Array(q.length); for (let k = 0; k < q.length; k++) out[k] = Math.round(Math.min(1, Math.max(0, q[k])) * 255); return out; };
/** "Tap the subject": keeps only the part of a mask joined to the place (u, v) (0..1 across and down) where the mask
 * is at least a quarter on, with a few pixels' margin for its soft edge; a tap off every part keeps it all. In place.
 * @param {{ width: number, height: number, data: Uint8Array }} m @param {number} u @param {number} v */
export function keepAt(m, u, v) {
  const { width: W, height: H, data } = m, x0 = Math.min(W - 1, Math.max(0, Math.floor(u * W))), y0 = Math.min(H - 1, Math.max(0, Math.floor(v * H)));
  if (data[y0 * W + x0] < 64) return m;
  const on = new Uint8Array(W * H), stack = [y0 * W + x0];
  on[stack[0]] = 1;
  while (stack.length) {
    const i = /** @type {number} */ (stack.pop()), x = i % W, y = (i - x) / W;
    for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) if (j >= 0 && !on[j] && data[j] >= 64) { on[j] = 1; stack.push(j); }
  }
  const near = box(Float32Array.from(on), W, H, 3);
  for (let i = 0; i < data.length; i++) if (near[i] === 0) data[i] = 0;
  return m;
}
