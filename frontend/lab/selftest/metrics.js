// @ts-check
// The truth harness's measures (docs/engineering/TRUTH.md), the same on the phone (this page) and in Node
// (scripts/truth/compare.mjs): plain arithmetic on RGBA bytes, no imports. Each takes `{ data, width, height }`
// (an ImageData, or the same shape from a PNG). Luminance is Rec. 709's weights on the 8-bit values as stored.

/** @typedef {{ data: Uint8ClampedArray | Uint8Array, width: number, height: number }} Img */

/** The tile periods a seam is looked for at: the full-size view's kept tiles (engine/tile-cache.js T = 96), its parts and
 * the X-Trans pattern's own 6 and 3 (a demosaic that leaves the pattern shows energy there), and 32 and 16 (smaller tiles). */
export const PERIODS = [96, 32, 16, 6, 3];

/** Luminance plane. @param {Img} im */
export function luma(im) {
  const { data, width: w, height: h } = im, L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = 0.2126 * data[4 * i] + 0.7152 * data[4 * i + 1] + 0.0722 * data[4 * i + 2];
  return L;
}

/** The part of `im` at (x, y), w × h. @param {Img} im @param {number} x @param {number} y @param {number} w @param {number} h @returns {Img} */
export function crop(im, x, y, w, h) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < h; j++) d.set(im.data.subarray(((y + j) * im.width + x) * 4, ((y + j) * im.width + x + w) * 4), j * w * 4);
  return { data: d, width: w, height: h };
}

/** Mean and largest absolute difference (of R, G, B), and PSNR in dB. @param {Img} a @param {Img} b */
export function diff(a, b) {
  let s = 0, m = 0, se = 0, n = 0;
  for (let i = 0; i < a.data.length; i += 4) for (let c = 0; c < 3; c++) { const d = a.data[i + c] - b.data[i + c], e = Math.abs(d); s += e; se += d * d; if (e > m) m = e; n++; }
  const mse = se / n;
  return { mean: s / n, max: m, psnr: mse ? 10 * Math.log10((255 * 255) / mse) : 99 };
}

/** `im` a third the size: each pixel the mean of a 3 × 3 square, taken in linear light (as a screen shows a picture
 * shrunk), whole squares only. What a 100 % picture looks like seen at a third. @param {Img} im @returns {Img} */
export function shrink3(im) {
  const w = Math.floor(im.width / 3), h = Math.floor(im.height / 3), d = new Uint8ClampedArray(w * h * 4);
  const lin = new Float32Array(256); for (let v = 0; v < 256; v++) { const x = v / 255; lin[v] = x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }
  const enc = (/** @type {number} */ x) => 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    let t = 0;
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) t += lin[im.data[((3 * y + j) * im.width + 3 * x + i) * 4 + c]];
    d[(y * w + x) * 4 + c] = Math.round(enc(t / 9)); d[(y * w + x) * 4 + 3] = 255;
  }
  return { data: d, width: w, height: h };
}
/** How rough a picture is: the RMS of its luminance less the mean of the 3 × 3 round each pixel (noise and the finest
 * texture alike; two pictures of one scene compare by it). @param {Img} im */
export function rough(im) {
  const L = luma(im), w = im.width, h = im.height;
  let s = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let m = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) m += L[(y + j) * w + x + i];
    const d = L[y * w + x] - m / 9; s += d * d; n++;
  }
  return n ? Math.sqrt(s / n) : 0;
}

/** SSIM of the luminance, over 8 × 8 windows every 4 pixels (Wang et al.'s constants for 8-bit values). @param {Img} a @param {Img} b */
export function ssim(a, b) {
  const A = luma(a), B = luma(b), w = a.width, h = a.height, C1 = (0.01 * 255) ** 2, C2 = (0.03 * 255) ** 2;
  let s = 0, n = 0;
  for (let y = 0; y + 8 <= h; y += 4) for (let x = 0; x + 8 <= w; x += 4) {
    let ma = 0, mb = 0, va = 0, vb = 0, cv = 0;
    for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) { const q = (y + j) * w + x + i; ma += A[q]; mb += B[q]; }
    ma /= 64; mb /= 64;
    for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) { const q = (y + j) * w + x + i, da = A[q] - ma, db = B[q] - mb; va += da * da; vb += db * db; cv += da * db; }
    va /= 63; vb /= 63; cv /= 63;
    s += ((2 * ma * mb + C1) * (2 * cv + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2)); n++;
  }
  return n ? s / n : 1;
}

/** Sharpness: the variance of the luminance's Laplacian, and the share of gradient energy at the finest scale against
 * twice as coarse (an MTF50-like proxy: a softer picture loses its finest scale first; 1 is flat, lower is softer).
 * @param {Img} im */
export function sharpness(im) {
  const L = luma(im), w = im.width, h = im.height;
  let s = 0, s2 = 0, n = 0, g1 = 0, g2 = 0;
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const q = y * w + x, d = 4 * L[q] - L[q - 1] - L[q + 1] - L[q - w] - L[q + w];
    s += d; s2 += d * d; n++;
    g1 += Math.abs(L[q + 1] - L[q - 1]) + Math.abs(L[q + w] - L[q - w]);
    g2 += Math.abs(L[q + 2] - L[q - 2]) + Math.abs(L[q + 2 * w] - L[q - 2 * w]);
  }
  return { lapVar: n ? s2 / n - (s / n) ** 2 : 0, fine: g2 ? g1 / g2 : 0 };
}

/** Seams at a fixed period: the absolute luminance step across each column (row) boundary (the mean of its smaller 80 % along
 * the boundary), folded by
 * (origin + x) mod `period` (the sensor's own phase when `ox`, `oy` say where the crop sits), and how far the strongest
 * phase stands above the median phase (0: no seam; 0.3: steps there are 30 % larger than elsewhere). Columns and rows
 * apart; the larger is the score. @param {Img} im @param {number} period @param {number} [ox] @param {number} [oy] */
export function seams(im, period, ox = 0, oy = 0) {
  const L = luma(im), w = im.width, h = im.height;
  const fold = (/** @type {Float64Array} */ g, /** @type {number} */ o) => {
    const s = new Float64Array(period), c = new Float64Array(period);
    for (let i = 1; i < g.length; i++) { const p = (((o + i) % period) + period) % period; s[p] += g[i]; c[p]++; }
    const v = [...s].map((x, i) => (c[i] ? x / c[i] : 0)), sorted = [...v].sort((a, b) => a - b), med = sorted[period >> 1];
    let best = 0; for (let i = 1; i < period; i++) if (v[i] > v[best]) best = i;
    if (v[best] < 0.05) return { score: 0, phase: best };
    return { score: v[best] / Math.max(med, 0.05) - 1, phase: best };
  };
  // each boundary's step as a trimmed mean over the line it runs along: a tile's seam runs the whole length, an edge of the
  // picture's own rarely does (a plain mean would be led by a few strong edges that happen to fall on the period)
  const med = (/** @type {Float32Array} */ a) => { a.sort(); const n = Math.max(1, Math.floor(a.length * 0.8)); let t = 0; for (let i = 0; i < n; i++) t += a[i]; return t / n; };   // the mean of the smaller 80 %
  const gx = new Float64Array(w), gy = new Float64Array(h), col = new Float32Array(h), row = new Float32Array(w);
  for (let x = 1; x < w; x++) { for (let y = 0; y < h; y++) col[y] = Math.abs(L[y * w + x] - L[y * w + x - 1]); gx[x] = med(col); }
  for (let y = 1; y < h; y++) { for (let x = 0; x < w; x++) row[x] = Math.abs(L[y * w + x] - L[(y - 1) * w + x]); gy[y] = med(row); }
  const cx = fold(gx, ox), cy = fold(gy, oy);
  return { score: Math.max(cx.score, cy.score), cols: cx, rows: cy };
}

/** Seams at every period in PERIODS (and any more given). @param {Img} im @param {number} [ox] @param {number} [oy] @param {number[]} [more] */
export function blockiness(im, ox = 0, oy = 0, more = []) {
  /** @type {Record<string, number>} */ const out = {};
  for (const p of [...new Set([...PERIODS, ...more])]) if (im.width > 3 * p && im.height > 3 * p) out[p] = +seams(im, p, ox, oy).score.toFixed(4);
  return out;
}

/** False colour: the high-frequency energy of the chroma (B − Y and R − Y), the mean absolute Laplacian, against the
 * luminance's own (a clean demosaic keeps chroma smooth where luminance has detail). @param {Img} im */
export function falseColour(im) {
  const { data, width: w, height: h } = im, L = luma(im), cb = new Float32Array(w * h), cr = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { cb[i] = data[4 * i + 2] - L[i]; cr[i] = data[4 * i] - L[i]; }
  let c = 0, l = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const q = y * w + x, lap = (/** @type {Float32Array} */ P) => Math.abs(4 * P[q] - P[q - 1] - P[q + 1] - P[q - w] - P[q + w]);
    c += lap(cb) + lap(cr); l += lap(L); n++;
  }
  return { chroma: n ? c / n : 0, ratio: l ? c / l : 0 };
}

/** The integer shift (dx, dy) of `b` against `a` within ±r pixels that best lines their luminance gradients up
 * (normalised cross-correlation over a central window). @param {Img} a @param {Img} b @param {number} [r] @param {number} [dx0] @param {number} [dy0] */
export function align(a, b, r = 12, dx0 = 0, dy0 = 0) {
  const A = luma(a), B = luma(b), grad = (/** @type {Float32Array} */ P, /** @type {number} */ w, /** @type {number} */ q) => P[q + 1] - P[q - 1] + P[q + w] - P[q - w];
  const W = Math.min(a.width, b.width), H = Math.min(a.height, b.height), win = Math.min(320, W - 2 * r - 8, H - 2 * r - 8);
  if (win < 32) return { dx: dx0, dy: dy0, ncc: 0 };
  const x0 = Math.floor((a.width - win) / 2), y0 = Math.floor((a.height - win) / 2);
  let best = { dx: dx0, dy: dy0, ncc: -2 };
  for (let dy = dy0 - r; dy <= dy0 + r; dy++) for (let dx = dx0 - r; dx <= dx0 + r; dx++) {
    let sab = 0, saa = 0, sbb = 0;
    for (let y = y0; y < y0 + win; y += 2) for (let x = x0; x < x0 + win; x += 2) {
      const xb = x + dx, yb = y + dy;
      if (xb < 1 || yb < 1 || xb >= b.width - 1 || yb >= b.height - 1) continue;
      const ga = grad(A, a.width, y * a.width + x), gb = grad(B, b.width, yb * b.width + xb);
      sab += ga * gb; saa += ga * ga; sbb += gb * gb;
    }
    const ncc = sab / Math.sqrt(saa * sbb || 1);
    if (ncc > best.ncc) best = { dx, dy, ncc };
  }
  return best;
}

/** Everything for one pair, `b` (new) against `a` (old), already the same size and lined up. @param {Img} a @param {Img} b @param {number} [ox] @param {number} [oy] */
export function pairReport(a, b, ox = 0, oy = 0) {
  const d = diff(a, b), sa = sharpness(a), sb = sharpness(b);
  return {
    mean: +d.mean.toFixed(3), max: d.max, psnr: +d.psnr.toFixed(2), ssim: +ssim(a, b).toFixed(4),
    sharpOld: +sa.lapVar.toFixed(1), sharpNew: +sb.lapVar.toFixed(1), sharpRatio: +(sb.lapVar / (sa.lapVar || 1)).toFixed(3), fineOld: +sa.fine.toFixed(3), fineNew: +sb.fine.toFixed(3),
    seamsOld: blockiness(a, ox, oy), seamsNew: blockiness(b, ox, oy), falseOld: +falseColour(a).ratio.toFixed(4), falseNew: +falseColour(b).ratio.toFixed(4),
  };
}

/** |a − b| × gain, as an image (for a person to see where they differ). @param {Img} a @param {Img} b @param {number} [gain] @returns {Img} */
export function amplified(a, b, gain = 8) {
  const d = new Uint8ClampedArray(a.data.length);
  for (let i = 0; i < d.length; i += 4) { for (let c = 0; c < 3; c++) d[i + c] = Math.abs(a.data[i + c] - b.data[i + c]) * gain; d[i + 3] = 255; }
  return { data: d, width: a.width, height: a.height };
}

/** Places worth looking at 100 %: the `n - 2` windows of most local detail (variance of a Laplacian over windows of about
 * 768 sensor pixels, none overlapping another), then the centre and a corner. From the fitted view's pixels.
 * @param {Uint8Array | Uint8ClampedArray} rgba @param {number} w @param {number} h @param {number} sensorW @param {number} n */
export function choosePoints(rgba, w, h, sensorW, n = 6) {
  const k = Math.max(8, Math.round((768 * w) / sensorW)), L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = 0.2126 * rgba[4 * i] + 0.7152 * rgba[4 * i + 1] + 0.0722 * rgba[4 * i + 2];
  const cands = [];
  for (let y = k; y + k < h - k; y += Math.max(2, k >> 2)) for (let x = k; x + k < w - k; x += Math.max(2, k >> 2)) {
    let s = 0, s2 = 0, m = 0;
    for (let j = y; j < y + k; j++) for (let i = x; i < x + k; i++) { const q = j * w + i, d = 4 * L[q] - L[q - 1] - L[q + 1] - L[q - w] - L[q + w]; s += d; s2 += d * d; m++; }
    cands.push({ u: (x + k / 2) / w, v: (y + k / 2) / h, score: s2 / m - (s / m) ** 2 });
  }
  cands.sort((a, b) => b.score - a.score);
  const out = /** @type {{ u: number, v: number, why: string }[]} */ ([]), far = (/** @type {{ u: number, v: number }} */ p) => out.every((q) => Math.abs(q.u - p.u) * w > 1.6 * k || Math.abs(q.v - p.v) * h > 1.6 * k);
  for (const c of cands) { if (out.length >= n - 2) break; if (far(c)) out.push({ u: +c.u.toFixed(4), v: +c.v.toFixed(4), why: 'detail' }); }
  out.push({ u: 0.5, v: 0.5, why: 'centre' }, { u: 0.12, v: 0.12, why: 'corner' });
  return out;
}

/** Whether the 100 % view agrees with the fitted picture where it lies (low frequencies only): the view (sensor
 * rectangle X, Y of `im`) averaged over cells of `k` sensor pixels, against the fitted picture's pixels there (`fit`
 * shows the sensor's `sensorW` pixels across its width). The mean and the 99th percentile of the absolute difference,
 * in levels of 255, over the cells wholly inside both. A full-size view that reads the tone mask or another plane from
 * the wrong place shows a ghost of elsewhere in the photo: large here, though sharpness and seams look fine.
 * @param {Img} im @param {number} X @param {number} Y @param {Img} fit @param {number} sensorW */
export function agreesWithFitted(im, X, Y, fit, sensorW) {
  const s = fit.width / sensorW, k = 1 / s, diffs = [];
  for (let fy = Math.ceil(Y * s); (fy + 1) * k <= Y + im.height; fy++) for (let fx = Math.ceil(X * s); (fx + 1) * k <= X + im.width; fx++) {
    if (fy >= fit.height || fx >= fit.width) continue;
    const x0 = Math.round(fx * k - X), y0 = Math.round(fy * k - Y), x1 = Math.min(im.width, Math.round((fx + 1) * k - X)), y1 = Math.min(im.height, Math.round((fy + 1) * k - Y));
    if (x0 < 0 || y0 < 0 || x1 <= x0 || y1 <= y0) continue;
    for (let c = 0; c < 3; c++) {
      let sum = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += im.data[(y * im.width + x) * 4 + c];
      diffs.push(Math.abs(sum / ((x1 - x0) * (y1 - y0)) - fit.data[(fy * fit.width + fx) * 4 + c]));
    }
  }
  if (!diffs.length) return { mean: 0, p99: 0, cells: 0 };
  diffs.sort((a, b) => a - b);
  return { mean: +(diffs.reduce((a, b) => a + b, 0) / diffs.length).toFixed(2), p99: +diffs[Math.floor(diffs.length * 0.99)].toFixed(2), cells: diffs.length / 3 };
}

/** Looks for a line the picture steps across harder than across the lines beside it, down and across a wide square
 * (wider than one of the network's 960 px blocks, so a block border is in it wherever the blocks lie): for every
 * column and row, its mean step against the mean of the steps three to six lines to each side. Gives the strongest
 * line, where it is, and what the picture's own detail reads (the 95th percentile): a border that shows stands well
 * above that, at one place. @param {{ data: Uint8ClampedArray | Uint8Array, width: number, height: number }} im */
export function seamScan(im) {
  const { width: w, height: h, data: d } = im, L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2];
  const one = (/** @type {boolean} */ down) => {
    const n = down ? h : w, m = down ? w : h, step = new Float32Array(n);
    for (let k = 1; k < n; k++) { let t = 0; for (let j = 0; j < m; j++) t += down ? Math.abs(L[k * w + j] - L[(k - 1) * w + j]) : Math.abs(L[j * w + k] - L[j * w + k - 1]); step[k] = t / m; }
    const ratios = /** @type {number[]} */ ([]); let max = 0, at = 0;
    for (let k = 8; k < n - 8; k++) { let b = 0; for (const o of [-6, -5, -4, -3, 3, 4, 5, 6]) b += step[k + o]; const r = step[k] / Math.max(0.05, b / 8); ratios.push(r); if (r > max) { max = r; at = k; } }
    ratios.sort((a, c) => a - c);
    const p95 = ratios[Math.floor(ratios.length * 0.95)] || 0;
    return { max: +max.toFixed(3), at, p95: +p95.toFixed(3), over: +(max / Math.max(0.2, p95)).toFixed(3) };
  };
  return { cols: one(false), rows: one(true) };
}
