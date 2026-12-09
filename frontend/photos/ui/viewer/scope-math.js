// @ts-check
// The viewing aids' arithmetic (docs/design/EDITOR-ARCHITECTURE.md §4.10), on RGBA bytes as a canvas or the engine's
// readback gives them (`{ data, width, height }`): no DOM, no engine, so Node proves each against pictures whose answer
// is known (tests/lab-viewer-scopes.test.mjs). Luma is Rec. 709's weights on the values as stored, as the truth
// harness's (frontend/lab/selftest/metrics.js), so a scope and a report agree.

/** @typedef {{ data: Uint8ClampedArray | Uint8Array, width: number, height: number }} Img */

const Y = [0.2126, 0.7152, 0.0722];
/** @param {number} r @param {number} g @param {number} b */
export const luma = (r, g, b) => Y[0] * r + Y[1] * g + Y[2] * b;

/** 256 bins of R, G, B and luma, every `step`-th pixel each way (a scope needs its shape, not every pixel). @param {Img} im @param {number} [step] */
export function histogram(im, step = 1) {
  const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256), l = new Uint32Array(256), d = im.data;
  let n = 0;
  for (let y = 0; y < im.height; y += step) for (let x = 0; x < im.width; x += step) {
    const i = (y * im.width + x) * 4;
    r[d[i]]++; g[d[i + 1]]++; b[d[i + 2]]++; l[Math.min(255, Math.round(luma(d[i], d[i + 1], d[i + 2])))]++; n++;
  }
  return { r, g, b, l, n };
}
/** A histogram from the engine's (gpu-aux.js: 256 bins of R, G, B and its own count), with luma estimated from them
 * (the engine counts no luma; the weighted mix of the channel histograms is its shape, near enough for the panel).
 * @param {{ r: ArrayLike<number>, g: ArrayLike<number>, b: ArrayLike<number>, all?: number }} h */
export function fromEngine(h) {
  const r = Uint32Array.from(h.r), g = Uint32Array.from(h.g), b = Uint32Array.from(h.b), l = new Uint32Array(256);
  for (let i = 0; i < 256; i++) l[i] = Math.round(Y[0] * r[i] + Y[1] * g[i] + Y[2] * b[i]);
  let n = 0; for (let i = 0; i < 256; i++) n += r[i];
  return { r, g, b, l, n: h.all || n };
}
/** The heights to draw, 0..1: linear against the tallest bin (the two end bins left out of the scale, so a clipped
 * spike does not flatten the rest), or log. @param {ArrayLike<number>} bins @param {boolean} log @param {number} [top] */
export function heights(bins, log, top) {
  let most = top || 0;
  if (!top) for (let i = 1; i < 255; i++) most = Math.max(most, bins[i]);
  most = Math.max(1, most);
  const out = new Float32Array(256), lm = Math.log1p(most);
  for (let i = 0; i < 256; i++) out[i] = Math.min(1, log ? Math.log1p(bins[i]) / lm : bins[i] / most);
  return out;
}

/** A waveform: for each of `cols` columns across the picture, how many of its pixels have each level (256 rows, level
 * 255 at the top row 0). `parade`: R, G and B side by side, a third of the columns each; else luma.
 * @param {Img} im @param {number} cols @param {boolean} [parade] @param {number} [step] */
export function waveform(im, cols, parade = false, step = 1) {
  const out = new Uint32Array(cols * 256), d = im.data, per = parade ? Math.floor(cols / 3) : cols;
  for (let y = 0; y < im.height; y += step) for (let x = 0; x < im.width; x += step) {
    const i = (y * im.width + x) * 4, c = Math.min(per - 1, Math.floor((x / im.width) * per));
    if (!parade) { const v = Math.min(255, Math.round(luma(d[i], d[i + 1], d[i + 2]))); out[(255 - v) * cols + c]++; continue; }
    for (let k = 0; k < 3; k++) out[(255 - d[i + k]) * cols + k * per + c]++;
  }
  return out;
}
/** A vectorscope: counts on a size × size grid of Cb (across) and Cr (up), Rec. 709's, the middle neutral.
 * @param {Img} im @param {number} size @param {number} [step] */
export function vectorscope(im, size, step = 1) {
  const out = new Uint32Array(size * size), d = im.data, h = size / 2;
  for (let y = 0; y < im.height; y += step) for (let x = 0; x < im.width; x += step) {
    const i = (y * im.width + x) * 4, r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255, l = luma(r, g, b);
    const cb = (b - l) / 1.8556, cr = (r - l) / 1.5748;   // each −0.5..0.5
    const px = Math.max(0, Math.min(size - 1, Math.floor(h + cb * 2 * h))), py = Math.max(0, Math.min(size - 1, Math.floor(h - cr * 2 * h)));
    out[py * size + px]++;
  }
  return out;
}

/** Rec. 709 (Cb, Cr) in −0.5..0.5 mapped to vivid sRGB bytes [r, g, b] for colorized vectorscope plotting.
 * @param {number} cb @param {number} cr @returns {[number, number, number]} */
export function chromaRgb(cb, cr) {
  const y = 0.62, r = y + 1.5748 * cr, b = y + 1.8556 * cb, g = y - 0.187324 * cb - 0.468124 * cr;
  const cl = (/** @type {number} */ v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  return [cl(r), cl(g), cl(b)];
}
/** Rec. 709 75 % color-bar target coordinates in (cb, cr) space (−0.5..0.5), plus the 123° skin-tone I-line unit vector. */
export const VECTOR_TARGETS = /** @type {const} */ ([
  { id: 'R', cb: -0.0859, cr: 0.375, ink: '#ff5252' },
  { id: 'Y', cb: -0.375, cr: 0.0344, ink: '#f2d94e' },
  { id: 'G', cb: -0.2891, cr: -0.3406, ink: '#57d675' },
  { id: 'C', cb: 0.0859, cr: -0.375, ink: '#54d9e8' },
  { id: 'B', cb: 0.375, cr: -0.0344, ink: '#5a94ff' },
  { id: 'M', cb: 0.2891, cr: 0.3406, ink: '#eb65db' },
]);
export const SKIN_LINE = /** @type {const} */ ({ cb: -0.2723, cr: 0.4193 });   // 123° Rec. 709 flesh line (radius 0.5)

/** False Color IRE exposure zones (Rec. 709 luma): purple <5 %, blue 5–15 %, green 45–55 % (middle grey),
 * pink 55–70 % (skin key), yellow 85–95 %, red ≥95 %; intermediate tones render as desaturated grey.
 * @param {Img} im */
export function falseColor(im) {
  const n = im.width * im.height, d = im.data, rgba = new Uint8ClampedArray(n * 4);
  const bands = { black: 0, shadow: 0, mid: 0, skin: 0, high: 0, clip: 0 };
  for (let p = 0; p < n; p++) {
    const i = p * 4, lv = luma(d[i], d[i + 1], d[i + 2]), ire = lv / 255;
    let r, g, b;
    if (ire < 0.05) { r = 120; g = 30; b = 200; bands.black++; }
    else if (ire < 0.15) { r = 35; g = 110; b = 245; bands.shadow++; }
    else if (ire >= 0.45 && ire < 0.55) { r = 55; g = 205; b = 85; bands.mid++; }
    else if (ire >= 0.55 && ire < 0.70) { r = 240; g = 145; b = 175; bands.skin++; }
    else if (ire >= 0.85 && ire < 0.95) { r = 245; g = 215; b = 45; bands.high++; }
    else if (ire >= 0.95) { r = 245; g = 35; b = 35; bands.clip++; }
    else { r = g = b = Math.round(lv); }
    rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 235;
  }
  return { rgba, bands };
}

/** Which pixels are clipped: within `threshold` levels of white (highlights) or of black (shadows). Per channel: any
 * one channel clipped counts (its bit in the mask: 1 R, 2 G, 4 B); else all three together. A mask byte a pixel: bit 3
 * (8) highlight, bit 4 (16) shadow, with the channel bits. @param {Img} im @param {number} threshold @param {boolean} perChannel */
export function clipping(im, threshold, perChannel) {
  const n = im.width * im.height, m = new Uint8Array(n), d = im.data, hi = 255 - threshold, lo = threshold;
  let highs = 0, lows = 0;
  for (let p = 0; p < n; p++) {
    const i = p * 4, r = d[i], g = d[i + 1], b = d[i + 2];
    const ch = (r >= hi ? 1 : 0) | (g >= hi ? 2 : 0) | (b >= hi ? 4 : 0), cl = (r <= lo ? 1 : 0) | (g <= lo ? 2 : 0) | (b <= lo ? 4 : 0);
    const H = perChannel ? ch !== 0 : ch === 7, L = perChannel ? cl !== 0 : cl === 7;
    if (H) { m[p] = 8 | ch; highs++; } else if (L) { m[p] = 16 | cl; lows++; }
  }
  return { mask: m, highs, lows };
}

// Display P3 → sRGB, linear, D65 both (the CSS Color 4 matrices)
const P3_TO_SRGB = [1.2249401, -0.2249404, 0, -0.0420569, 1.0420571, 0, -0.0196376, -0.0786361, 1.0982735];
const lin = (/** @type {number} */ v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
/** Which pixels of a Display P3 picture lie outside sRGB (a gamut warning for an sRGB file or screen): a mask byte a
 * pixel, 1 outside; `tol` lets the rounding of 8 bits pass. When `wide` is false (an sRGB canvas), every pixel already
 * lies inside sRGB, so nothing is flagged. @param {Img} im @param {number} [tol] @param {boolean} [wide] */
export function outOfSrgb(im, tol = 0.004, wide = true) {
  const n = im.width * im.height, m = new Uint8Array(n), d = im.data;
  if (!wide) return { mask: m, out: 0 };
  let out = 0;
  for (let p = 0; p < n; p++) {
    const r = lin(d[p * 4]), g = lin(d[p * 4 + 1]), b = lin(d[p * 4 + 2]);
    for (let k = 0; k < 3; k++) { const v = P3_TO_SRGB[k * 3] * r + P3_TO_SRGB[k * 3 + 1] * g + P3_TO_SRGB[k * 3 + 2] * b; if (v < -tol || v > 1 + tol) { m[p] = 1; out++; break; } }
  }
  return { mask: m, out };
}

/** Focus mask: the luma's edge energy (Sobel), a byte a pixel 0..255, and which pixels pass `share` of the strongest
 * found (the 99.5th percentile, so one hot pixel does not set it). Sharp detail passes; a blurred copy of the same picture
 * passes far less. @param {Img} im @param {number} [share] */
export function focus(im, share = 0.35) {
  const w = im.width, h = im.height, d = im.data, L = new Float32Array(w * h), E = new Float32Array(w * h);
  for (let p = 0; p < w * h; p++) L[p] = luma(d[p * 4], d[p * 4 + 1], d[p * 4 + 2]);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const q = y * w + x;
    const gx = L[q - w + 1] + 2 * L[q + 1] + L[q + w + 1] - L[q - w - 1] - 2 * L[q - 1] - L[q + w - 1];
    const gy = L[q + w - 1] + 2 * L[q + w] + L[q + w + 1] - L[q - w - 1] - 2 * L[q - w] - L[q - w + 1];
    E[q] = Math.hypot(gx, gy);
  }
  const sorted = Float32Array.from(E).sort(), ref = Math.max(8, sorted[Math.floor(sorted.length * 0.995)]), cut = ref * share;
  const m = new Uint8Array(w * h);
  let on = 0;
  for (let p = 0; p < w * h; p++) if (E[p] >= cut) { m[p] = Math.min(255, Math.round((E[p] / ref) * 255)); on++; }
  return { mask: m, on, ref };
}

/** The lines of a grid over the picture, as segments in shares of it: thirds, golden (the phi grid), diagonal (each
 * corner's diagonal and its perpendiculars from the other corners), square (cells as near square as fit, `n` across the
 * shorter side), or n × m. @param {string} kind @param {number} [n] @param {number} [m] @param {number} [aspect] width / height
 * @returns {[number, number, number, number][]} */
export function gridLines(kind, n = 3, m = n, aspect = 1.5) {
  /** @type {[number, number, number, number][]} */
  const out = [];
  const cols = (/** @type {number[]} */ xs) => { for (const x of xs) out.push([x, 0, x, 1]); }, rows = (/** @type {number[]} */ ys) => { for (const y of ys) out.push([0, y, 1, y]); };
  const even = (/** @type {number} */ k) => Array.from({ length: Math.max(0, k - 1) }, (_, i) => (i + 1) / k);
  if (kind === 'thirds') { cols(even(3)); rows(even(3)); }
  else if (kind === 'golden') { const g = 1 / (1 + 1.6180339887); cols([g, 1 - g]); rows([g, 1 - g]); }
  else if (kind === 'diagonal') {
    out.push([0, 0, 1, 1], [1, 0, 0, 1]);
    // from each other corner, the line meeting a diagonal at right angles (in the picture's own proportions)
    const s = (aspect * aspect) / (1 + aspect * aspect);   // where the perpendicular from a corner meets the diagonal, in shares along it
    out.push([1, 0, s, s], [0, 1, 1 - s, 1 - s], [0, 0, 1 - s, s], [1, 1, s, 1 - s]);
  } else if (kind === 'square') {
    const across = aspect >= 1 ? Math.max(1, Math.round(n * aspect)) : n, down = aspect >= 1 ? n : Math.max(1, Math.round(n / aspect));
    cols(even(across)); rows(even(down));
  } else if (kind === 'grid') { cols(even(n)); rows(even(m)); }
  return out;
}

/** sRGB or Display P3 bytes as CIE L*a*b* (D65), for the probe. @param {number} r @param {number} g @param {number} b @param {boolean} [wide] */
export function lab(r, g, b, wide = false) {
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (wide ? 0.486571 * R + 0.265668 * G + 0.198217 * B : 0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047;
  const Yv = wide ? 0.228975 * R + 0.691739 * G + 0.079287 * B : 0.2126729 * R + 0.7151522 * G + 0.0721750 * B;
  const Z = (wide ? 0.0 * R + 0.045113 * G + 1.043944 * B : 0.0193339 * R + 0.1191920 * G + 0.9503041 * B) / 1.08883;
  const f = (/** @type {number} */ t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(X), fy = f(Yv), fz = f(Z);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}
