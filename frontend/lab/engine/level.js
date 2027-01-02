// @ts-check
// Auto level: how far the picture's lines lean. Every strong edge votes for the angle its line makes with the
// nearer of level and upright; buildings and horizons agree with each other, clutter does not, so the tallest
// peak within 15° is the lean (a Hough vote on edge directions).

/** The lean in degrees, clockwise positive (0 when nothing agrees). Turn the picture by its opposite to level it.
 * @param {ImageData} im */
export function tilt(im) {
  const s = Math.max(1, Math.round(im.width / 640)), w = Math.floor(im.width / s), h = Math.floor(im.height / s), L = new Float32Array(w * h), d = im.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let b = 0; b < s; b++) for (let a = 0; a < s; a++) { const i = ((y * s + b) * im.width + x * s + a) * 4; sum += d[i] * 0.3 + d[i + 1] * 0.6 + d[i + 2] * 0.1; }
    L[y * w + x] = sum / (s * s);
  }
  const BIN = 0.25, HALF = 15, n = Math.round((2 * HALF) / BIN) + 1, votes = new Float64Array(n);
  let all = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, gx = L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - 1] - L[i + w - 1], gy = L[i + w - 1] + 2 * L[i + w] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - w] - L[i - w + 1];
    const m = gx * gx + gy * gy;
    if (m < 40 * 40) continue;
    // the line runs at right angles to the gradient; from the nearer of level and upright it is off by this
    const a = ((((Math.atan2(gy, gx) * 180) / Math.PI) % 90) + 135) % 90 - 45;
    all += m;
    if (Math.abs(a) <= HALF) votes[Math.round((a + HALF) / BIN)] += m;
  }
  let best = 0, top = 0;
  const soft = (/** @type {number} */ k) => { let v = 0; for (let j = -2; j <= 2; j++) v += votes[Math.max(0, Math.min(n - 1, k + j))] * (3 - Math.abs(j)); return v; };
  for (let k = 0; k < n; k++) { const v = soft(k); if (v > top) { top = v; best = k; } }
  if (!all || top / 9 < all * 0.004) return 0;   // no direction stands out
  const l = soft(best - 1), r = soft(best + 1), fine = l + r - 2 * top ? (0.5 * (l - r)) / (l + r - 2 * top) : 0;
  return (best + fine) * BIN - HALF;
}

/** The upright lines of a picture (a building's edges), as how they lean across it: a line at x (0..1 of the width) leans
 * `a + b (x − 0.5)`, in px across for each px down. Every strong edge within 20° of upright votes for the leans it fits (a
 * Hough vote over a and b), so walls that agree win over branches that do not. Null when too few agree.
 * @param {ImageData} im the picture with nothing turned or tilted @returns {{ a: number, b: number, share: number } | null} */
export function uprights(im) {
  const s = Math.max(1, Math.round(im.width / 480)), w = Math.floor(im.width / s), h = Math.floor(im.height / s), A0 = new Float32Array(w * h), L = new Float32Array(w * h), d = im.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let b = 0; b < s; b++) for (let a = 0; a < s; a++) { const i = ((y * s + b) * im.width + x * s + a) * 4; sum += d[i] * 0.3 + d[i + 1] * 0.6 + d[i + 2] * 0.1; }
    A0[y * w + x] = sum / (s * s);
  }
  // softened along the wall more than across it: a hard edge is a stair of pixels, and its lean is read from several steps
  for (let y = 3; y < h - 3; y++) for (let x = 1; x < w - 1; x++) { let sum = 0; for (let j = -3; j <= 3; j++) { const i = (y + j) * w + x; sum += (A0[i - 1] + 2 * A0[i] + A0[i + 1]) * (4 - Math.abs(j)); } L[y * w + x] = sum / 64; }
  const pts = /** @type {[number, number, number, number][]} */ ([]);   // where across, its lean, how strong, where down (both from the middle, in widths)
  for (let y = 4; y < h - 4; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x, gx = L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - 1] - L[i + w - 1], gy = L[i + w - 1] + 2 * L[i + w] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - w] - L[i - w + 1];
    const m = Math.hypot(gx, gy);
    if (m < 40 || Math.abs(gy) > Math.abs(gx) * 0.364) continue;   // (the line runs across the gradient: dx/dy = −gy/gx)
    pts.push([x / w - 0.5, -gy / gx, Math.min(m, 300), (y - h / 2) / w]);
  }
  if (pts.length < 200) return null;
  const every = Math.max(1, Math.floor(pts.length / 6000)), some = pts.filter((_, i) => i % every === 0);
  const A = 45, B = 41, da = 0.008, db = 0.02, votes = new Float64Array(A * B);
  let all = 0;
  for (const [x, t, m] of some) {
    all += m;
    for (let j = 0; j < B; j++) { const a = (t - (j - 20) * db * x) / da + 22, k = Math.round(a); if (k > 0 && k < A - 1) { const f = a - k; votes[j * A + k] += m * (1 - f * f); votes[j * A + k - 1] += m * 0.3; votes[j * A + k + 1] += m * 0.3; } }
  }
  let best = 0, at = -1;
  for (let i = 0; i < votes.length; i++) { const k = i % A, j = (i - k) / A, v = votes[i] * (1 - 0.004 * (Math.abs(k - 22) + Math.abs(j - 20))); if (v > best) { best = v; at = i; } }   // (of two that tie, the one nearer to what is there)
  const a0 = ((at % A) - 22) * da, b0 = (Math.floor(at / A) - 20) * db;
  // then the least squares of those that agree, twice
  let a = a0, b = b0, agree = 0;
  for (const tol of [0.025, 0.014]) {
    let S = 0, X = 0, T = 0, XX = 0, XT = 0;
    for (const [x, lean, m, y] of some) { const t = lean * (1 + b * y); if (Math.abs(t - a - b * x) > tol) continue;   // (lines that close in lean more the nearer they are to where they meet)
      S += m; X += m * x; T += m * t; XX += m * x * x; XT += m * x * t; }
    agree = S;
    const q = S * XX - X * X; if (!(S > 0)) return null;
    if (q > S * S * 0.002) { b = (S * XT - X * T) / q; a = (T - b * X) / S; } else { b = 0; a = T / S; }   // (all in one place across: nothing to tell a tilt by, only a lean)
  }
  const share = agree / all;
  return share < 0.12 || Math.abs(a) > 0.2 || Math.abs(b) > 0.5 ? null : { a, b, share };
}
