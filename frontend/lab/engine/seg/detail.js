// @ts-check
// Remove at full size: LaMa sees at most 512 × 512 (best.js LAMA), so a hole cropped at the sensor's full resolution
// with what surrounds it (patch.js `cropFull`) is filled at 512 for its structure (what goes where: a horizon, a wall's
// edge, the colour of the grass), and that fill, made large again, is smooth. Here its fine detail is put back from the
// photo's own pixels round the hole, at full resolution: guided texture transfer. The picture is split into a low part
// (a blur as wide as one of LaMa's pixels) and the detail above it; in the hole the low part is LaMa's, and each block
// of the detail is copied from the block outside the hole whose low part looks most like the fill's there (a
// PatchMatch-like search: random tries, a neighbour's match moved along, and small steps round the best), the blocks
// overlapping and blended with raised-cosine weights. So grass gets grass's grain and sky stays clean, the grain and
// sharpness match the photo's, and nothing is invented that the fill's structure does not already say.
// What it cannot do: make up structure at full size that LaMa did not see at 512 (a fence's thin wires across a large
// hole stay soft), or find a texture the photo does not have round the hole.

const B = 16, STEP = B / 2, GRID = 4;   // a block's side, the step between blocks (half: the cosine weights sum to one), a descriptor's samples each way

/** The fill with its detail: `pic` three planes (0..255) w × h, `hole` 1 where filled, `coarse` LaMa's fill made large
 * (three planes, the same size), `scale` the picture's pixels to one of LaMa's (more than 1). Returns three planes.
 * @param {Float32Array} pic @param {Float32Array} hole @param {Float32Array} coarse @param {number} w @param {number} h @param {number} scale
 * @param {() => number} [random] */
export function detail(pic, hole, coarse, w, h, scale, random = mulberry(1)) {
  const n = w * h, base = new Float32Array(3 * n);
  for (let k = 0; k < 3; k++) for (let i = 0; i < n; i++) base[k * n + i] = hole[i] > 0 ? coarse[k * n + i] : pic[k * n + i];
  const r = Math.max(1, Math.round(scale / 2)), low = new Float32Array(3 * n);
  for (let k = 0; k < 3; k++) low.set(blur(base.subarray(k * n, (k + 1) * n), w, h, r), k * n);
  // where a block may be copied from: wholly outside the hole (grown by the blur's reach, where the low part is the photo's own)
  const grown = grow(hole, w, h, 3 * r + 1), sum = integral(grown, w, h);
  const clear = (/** @type {number} */ x, /** @type {number} */ y) => x >= 0 && y >= 0 && x + B <= w && y + B <= h && area(sum, w, x, y, x + B, y + B) === 0;
  const desc = (/** @type {number} */ x, /** @type {number} */ y, /** @type {Float32Array} */ out) => {
    let j = 0; for (let k = 0; k < 3; k++) for (let gy = 0; gy < GRID; gy++) for (let gx = 0; gx < GRID; gx++) out[j++] = low[k * n + (y + ((gy + 0.5) * B) / GRID | 0) * w + x + ((gx + 0.5) * B / GRID | 0)];
  };
  const pool = /** @type {number[]} */ ([]);   // places blocks may come from, on a 2-pixel grid, at most 6000 of them
  for (let y = 0; y + B <= h; y += 2) for (let x = 0; x + B <= w; x += 2) if (clear(x, y)) pool.push(y * w + x);
  for (let i = pool.length - 1; i > 0 && pool.length > 6000; i--) { const j = Math.floor(random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  if (pool.length > 6000) pool.length = 6000;
  if (!pool.length) return base;   // nothing round the hole to take detail from: LaMa's fill as it is
  // the blocks to fill: every block on the step's grid that touches the hole
  const hs = integral(hole, w, h), cols = Math.ceil((w - B) / STEP) + 1, rows = Math.ceil((h - B) / STEP) + 1, src = new Int32Array(cols * rows).fill(-1);
  const D = 3 * GRID * GRID, want = new Float32Array(D), got = new Float32Array(D);
  const cost = (/** @type {number} */ p) => { desc(p % w, (p / w) | 0, got); let s = 0; for (let j = 0; j < D; j++) { const d = got[j] - want[j]; s += d * d; } return s; };
  const acc = new Float32Array(3 * n), wsum = new Float32Array(n), win = new Float32Array(B);
  let want2 = 0;   // the copied detail's own strength (weighted): blending overlapping blocks lowers it, so it is given back below
  for (let i = 0; i < B; i++) win[i] = Math.sin((Math.PI * (i + 0.5)) / B) ** 2;
  for (let by = 0; by < rows; by++) for (let bx = 0; bx < cols; bx++) {
    const x = Math.min(bx * STEP, w - B), y = Math.min(by * STEP, h - B);
    if (area(hs, w, x, y, x + B, y + B) === 0) continue;
    desc(x, y, want);
    let best = -1, bc = Infinity;
    const tryAt = (/** @type {number} */ p, /** @type {number} */ bias = 1) => { if (p < 0) return; const c = cost(p) * bias; if (c < bc) { bc = c; best = p; } };
    // a neighbour's match moved along (its texture goes on: coherent detail), each a little favoured
    const fromLeft = bx > 0 ? src[by * cols + bx - 1] : -1, fromUp = by > 0 ? src[(by - 1) * cols + bx] : -1;
    if (fromLeft >= 0 && clear((fromLeft % w) + STEP, (fromLeft / w) | 0)) tryAt(fromLeft + STEP, 0.85);
    if (fromUp >= 0 && clear(fromUp % w, ((fromUp / w) | 0) + STEP)) tryAt(fromUp + STEP * w, 0.85);
    for (let t = 0; t < 160; t++) tryAt(pool[Math.floor(random() * pool.length)]);
    for (let rad = 8; rad >= 1 && best >= 0; rad >>= 1) {   // small steps round the best
      const bx0 = best % w, by0 = (best / w) | 0;
      for (const [dx, dy] of [[rad, 0], [-rad, 0], [0, rad], [0, -rad]]) if (clear(bx0 + dx, by0 + dy)) tryAt((by0 + dy) * w + bx0 + dx);
    }
    src[by * cols + bx] = best;
    if (best < 0) continue;
    const sx = best % w, sy = (best / w) | 0;
    for (let v = 0; v < B; v++) for (let u = 0; u < B; u++) {
      const t = (y + v) * w + x + u, s = (sy + v) * w + sx + u, q = win[u] * win[v];
      for (let k = 0; k < 3; k++) { const d = pic[k * n + s] - low[k * n + s]; acc[k * n + t] += q * d; want2 += q * d * d; }
      wsum[t] += q;
    }
  }
  // the blend of two blocks that differ is weaker than either (their detail partly cancels): one gain over the hole gives
  // the detail the strength of what it was copied from (at most 1.6 times: where neighbours agree, the blend is not weaker)
  let got2 = 0, ws = 0;
  for (let i = 0; i < n; i++) if (wsum[i] > 1e-3) { ws += wsum[i]; for (let k = 0; k < 3; k++) got2 += (acc[k * n + i] / wsum[i]) ** 2 * wsum[i]; }
  const gain = got2 > 0 ? Math.min(1.6, Math.max(1, Math.sqrt(want2 / got2))) : 1, out = base;
  for (let i = 0; i < n; i++) if (hole[i] > 0 && wsum[i] > 1e-3) for (let k = 0; k < 3; k++) out[k * n + i] = Math.min(255, Math.max(0, low[k * n + i] + (gain * acc[k * n + i]) / wsum[i]));
  return out;
}

/** A blur of radius r (three box passes each way: close to a Gaussian). @param {Float32Array} a @param {number} w @param {number} h @param {number} r */
export function blur(a, w, h, r) {
  let x = Float32Array.from(a);
  for (let pass = 0; pass < 3; pass++) x = box(box(x, w, h, r, true), w, h, r, false);
  return x;
}
/** One box pass, along the rows or down the columns. @param {Float32Array} a @param {number} w @param {number} h @param {number} r @param {boolean} rows */
function box(a, w, h, r, rows) {
  const out = new Float32Array(a.length), L = rows ? w : h, lines = rows ? h : w, step = rows ? 1 : w, gap = rows ? w : 1, k = 1 / (2 * r + 1);
  for (let l = 0; l < lines; l++) {
    const o = l * gap, at = (/** @type {number} */ i) => a[o + Math.min(L - 1, Math.max(0, i)) * step];
    let s = 0; for (let i = -r; i <= r; i++) s += at(i);
    for (let i = 0; i < L; i++) { out[o + i * step] = s * k; s += at(i + r + 1) - at(i - r); }
  }
  return out;
}
/** The mask grown by r pixels (a square). @param {Float32Array} m @param {number} w @param {number} h @param {number} r */
function grow(m, w, h, r) {
  const s = integral(m, w, h), out = new Float32Array(m.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = area(s, w, Math.max(0, x - r), Math.max(0, y - r), Math.min(w, x + r + 1), Math.min(h, y + r + 1)) > 0 ? 1 : 0;
  return out;
}
/** Summed area of (m > 0). @param {Float32Array} m @param {number} w @param {number} h */
function integral(m, w, h) {
  const s = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += m[y * w + x] > 0 ? 1 : 0; s[(y + 1) * (w + 1) + x + 1] = s[y * (w + 1) + x + 1] + row; } }
  return s;
}
const area = (/** @type {Float64Array} */ s, /** @type {number} */ w, /** @type {number} */ x0, /** @type {number} */ y0, /** @type {number} */ x1, /** @type {number} */ y1) => s[y1 * (w + 1) + x1] - s[y0 * (w + 1) + x1] - s[y1 * (w + 1) + x0] + s[y0 * (w + 1) + x0];
/** A small seeded random source (the same hole fills the same way). @param {number} seed */
export function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
