// @ts-check
// Retouching: a spot of the photo replaced by another spot of it. Clone copies the source as it is; Heal and
// Remove also bring it to the brightness and colour of what surrounds the spot, so only its texture is borrowed.
// The copy is made on the sensor's own values, before anything else sees them, in two places that follow one
// rule (mend.js): where the editing copy is laid out as the picture (warp.js) and where full resolution is made
// from the sensor (demosaic.js). So a retouched photo is retouched at every zoom, in every tile and in the export.
//
// A spot is kept in mask units (local.js: the upright, uncropped picture, in units of its width) and turned into
// sensor pixels here. The source is a whole number of the sensor's colour pattern away (6 pixels), so each
// colour's site takes a site of the same colour.
//
// Heal's blend is a membrane, the way Poisson cloning works: the source is multiplied, per colour, by a smooth field
// that is harmonic over the spot (a level, a tilt, a saddle and a three-fold bend: the disc's harmonic functions up to
// the third) and matches, on a ring just outside it, how the spot's surroundings differ from the source's. So the
// source's texture comes across and its tone and colour become the destination's, with no seam at the rim. The field is
// fitted by weighted least squares to 32 samples of the ring; samples that sit on something else (another speck, the
// stroke itself, an edge one side lacks) are found by their misfit and left out, and a fit from few samples keeps to
// the lower orders.
//
// A brush stroke (`path`) is healed as a chain of discs along it, each fitted on the part of its ring that lies off the
// stroke, all with one source offset; each disc takes one of the passes' 32 places (`MOST`), so a long stroke takes
// several (its discs are spaced at up to 0.8 of its radius, more widely when places run short: `discs`).
import { fromUpright } from './warp.js';
import { SPOTS, SPOT_ROWS } from './mend.js';

/** @typedef {{ x: number, y: number, r: number, sx: number, sy: number, tool: 'Heal' | 'Clone' | 'Remove', feather: number, opacity: number, path?: number[] }} Spot
 * its centre and radius, its source's centre (mask units); feather and opacity 0..1; `path`: a brush stroke's centre line
 * [x0, y0, x1, y1, …] (mask units, its first point the centre `x, y`), healed along with radius `r` */
export const MOST = SPOTS, ROWS = SPOT_ROWS, FLOATS = MOST * ROWS * 4;
const RING = 32, OUT = 1.2;   // the samples round a spot that say what surrounds it, and how far out they sit (in radii)
/** The harmonic basis at angle t on the ring (ρ = OUT, in the spot's radii): what the shader's seven numbers multiply. */
const basis = (/** @type {number} */ t) => [1, OUT * Math.cos(t), OUT * Math.sin(t), OUT ** 2 * Math.cos(2 * t), OUT ** 2 * Math.sin(2 * t), OUT ** 3 * Math.cos(3 * t), OUT ** 3 * Math.sin(3 * t)];
/** How far each coefficient may go (stops): a level ±2, a tilt ±1, the bends ±0.5. */
const LIMIT = [2, 1, 1, 0.5, 0.5, 0.5, 0.5];

/** The mean of the editing copy's three colours around a sensor position (a 3 × 3 of its pixels). */
function around(/** @type {{ proxy: Uint16Array, width: number, height: number }} */ img, /** @type {number} */ cell, /** @type {number} */ sx, /** @type {number} */ sy) {
  const { proxy: d, width: w, height: h } = img, x0 = Math.round(sx / cell - 0.5), y0 = Math.round(sy / cell - 0.5), s = [0, 0, 0];
  for (let y = y0 - 1; y <= y0 + 1; y++) for (let x = x0 - 1; x <= x0 + 1; x++) { const i = (Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * 4; s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; }
  return s;
}
/** Solves A x = b (n × n, row-major) by elimination with pivoting; small, so plain. @param {number[][]} A @param {number[]} b */
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / d; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / (r[i] || 1e-12));
}
/** The membrane's seven numbers for one colour from ring samples `L` (stops) at angles `t`, weights `w` (0: left out):
 * weighted least squares, the higher orders held back (ridge) as the samples thin, clamped to `LIMIT`. Exported for the
 * tests. @param {number[]} L @param {number[]} t @param {number[]} w */
export function membrane(L, t, w) {
  const n = 7, A = Array.from({ length: n }, () => new Array(n).fill(0)), b = new Array(n).fill(0);
  let mass = 0;
  for (let k = 0; k < L.length; k++) { if (!w[k]) continue; const B = basis(t[k]); mass += w[k]; for (let i = 0; i < n; i++) { b[i] += w[k] * B[i] * L[k]; for (let j = 0; j < n; j++) A[i][j] += w[k] * B[i] * B[j]; } }
  if (mass < 1) return new Array(n).fill(0);
  // full weight round the ring (32): almost no pull to zero; a quarter of it: the bends mostly go, a tilt stays
  const thin = Math.max(0, 1 - mass / L.length), ridge = [0, 0.02, 0.02, 0.2, 0.2, 0.4, 0.4].map((v) => mass * (1e-4 + v * thin * thin * 4));
  for (let i = 0; i < n; i++) A[i][i] += ridge[i] * OUT ** (2 * Math.ceil(i / 2));
  return solve(A, b).map((v, i) => Math.max(-LIMIT[i], Math.min(LIMIT[i], v)));
}
/** How a source's surroundings differ from the spot's own, fitted to the ring (`membrane`, per colour, twice: the second
 * time without the samples the first fit missed by much); the rows mend.js adds up, and how badly the fit misses (the
 * texture that differs). `off`: whether a ring point lies on the spot's own stroke (it would be the defect).
 * @param {any} img @param {number} cell @param {number[]} c the spot's centre on the sensor @param {number} r @param {number[]} o the way to the source
 * @param {(x: number, y: number) => boolean} [off] */
function fit(img, cell, c, r, o, off) {
  const t = Array.from({ length: RING }, (_, k) => (k / RING) * 2 * Math.PI), L = [0, 1, 2].map(() => new Array(RING).fill(0)), w = new Array(RING).fill(1);
  for (let k = 0; k < RING; k++) {
    const x = c[0] + OUT * r * Math.cos(t[k]), y = c[1] + OUT * r * Math.sin(t[k]);
    if (off?.(x, y)) { w[k] = 0; continue; }
    const d = around(img, cell, x, y), s = around(img, cell, x + o[0], y + o[1]);
    for (let ch = 0; ch < 3; ch++) L[ch][k] = Math.log2((d[ch] + 64) / (s[ch] + 64));
  }
  const at = (/** @type {number[]} */ f, /** @type {number} */ k) => basis(t[k]).reduce((s, v, i) => s + v * f[i], 0);
  let coef = L.map((l) => membrane(l, t, w));
  // the samples a first fit misses by more than three times the typical miss (and by a tenth of a stop): left out
  const miss0 = t.map((_, k) => (w[k] ? Math.max(...[0, 1, 2].map((ch) => Math.abs(L[ch][k] - at(coef[ch], k)))) : 0));
  const typical = [...miss0.filter((_, k) => w[k])].sort((a, b) => a - b)[Math.floor(w.filter(Boolean).length / 2)] || 0;
  const w2 = w.map((v, k) => (v && miss0[k] > Math.max(0.1, 3 * typical) ? 0 : v));
  if (w2.filter(Boolean).length >= 8 && w2.some((v, k) => v !== w[k])) coef = L.map((l) => membrane(l, t, w2));
  let miss = 0, used = 0;
  for (let k = 0; k < RING; k++) if (w2[k]) { used++; for (let ch = 0; ch < 3; ch++) miss += (L[ch][k] - at(coef[ch], k)) ** 2; }
  const rows = coef.flatMap((f) => [[f[0], f[1], f[2], f[3]], [f[4], f[5], f[6], 0]]);
  return { rows, miss: used ? miss / used : 1, lift: Math.abs(coef[1][0]), used };
}
/** A spot on the sensor: its centre, its radius, and the way to its source in whole patterns. @param {{ x: number, y: number, r: number, sx: number, sy: number }} s @param {import('./warp.js').Geo} g */
function placed(s, g) {
  const uw = g.rot % 2 ? g.H : g.W, c = fromUpright(g, s.x * uw, s.y * uw), e = fromUpright(g, (s.x + s.r) * uw, s.y * uw), src = fromUpright(g, s.sx * uw, s.sy * uw);
  return { c, r: Math.max(2, Math.hypot(e[0] - c[0], e[1] - c[1])), o: [Math.round((src[0] - c[0]) / 6) * 6, Math.round((src[1] - c[1]) / 6) * 6] };
}
/** The discs a spot is drawn as (mask units): one for a circle; for a stroke, its path walked at `step` radii.
 * @param {Spot} s @param {number} [step] */
export function discs(s, step = 0.8) {
  const p = s.path;
  if (!p || p.length < 4 || !(s.r > 0) || !(step > 0)) return [[s.x, s.y]];
  const out = [[p[0], p[1]]], gap = Math.max(step * s.r, 1e-4);
  let left = gap;
  for (let i = 2; i + 1 < p.length; i += 2) {
    const ax = p[i - 2], ay = p[i - 1], dx = p[i] - ax, dy = p[i + 1] - ay, len = Math.hypot(dx, dy);
    if (!(len > 0)) continue;
    let at = 0;
    while (len - at >= left) { at += left; out.push([ax + (dx * at) / len, ay + (dy * at) / len]); left = gap; }
    left -= len - at;
  }
  const last = out[out.length - 1], ex = p[p.length - 2], ey = p[p.length - 1];
  if (Math.hypot(ex - last[0], ey - last[1]) > 0.25 * s.r) out.push([ex, ey]);
  return out;
}
/** Whether a point (mask units) lies within a stroke (closer than its radius, and a little, to its path). @param {Spot} s @param {number} x @param {number} y */
export function onStroke(s, x, y) {
  const p = s.path || [s.x, s.y], R = s.r * 1.08;
  for (let i = 0; i + 1 < p.length; i += 2) {
    const ax = p[i], ay = p[i + 1], bx = p[i + 2] ?? ax, by = p[i + 3] ?? ay, dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    const u = L2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)) : 0;
    if (Math.hypot(x - ax - u * dx, y - ay - u * dy) < R) return true;
  }
  return false;
}
/** The spots laid out as the discs the passes draw, at most `MOST` in all: each stroke spaced more widely as places
 * run short (to at most its radius), and what does not fit left out (the list says how many places are used). @param {Spot[]} spots */
export function layout(spots) {
  const out = /** @type {{ s: Spot, x: number, y: number }[]} */ ([]);
  for (const s of spots) {
    if (/** @type {any} */ (s).patch) continue;   // Remove's fill (patch.js): laid in by the warp, not healed
    if (out.length >= MOST) break;
    let d = discs(s);
    if (out.length + d.length > MOST && s.path) d = discs(s, 1.0);
    for (const [x, y] of d.slice(0, MOST - out.length)) out.push({ s, x, y });
  }
  return out;
}
/** Places in the passes a list of spots takes (a circle one, a stroke one a disc). @param {Spot[]} spots */
export const placesOf = (spots) => spots.reduce((n, s) => n + (/** @type {any} */ (s).patch ? 0 : discs(s).length), 0);

/** The spots as the passes carry them, eight rows each: centre and radius on the sensor, feather · the way to the
 * source, opacity · then for red, green and blue two rows of the stops to add (`fit`). Null for none.
 * @param {Spot[] | null | undefined} spots @param {import('./warp.js').Geo} g @param {{ proxy: Uint16Array, width: number, height: number }} img the editing copy */
export function spotRows(spots, g, img) {
  if (!spots?.length) return null;
  const live = layout(spots), out = new Float32Array(4 + FLOATS), cell = g.W / img.width, uw = g.rot % 2 ? g.H : g.W;
  out[0] = live.length;
  // one offset a stroke, from its first disc, so its discs agree; a stroke's ring left out where it lies on the stroke:
  // each ring point taken back to mask units through the geometry's local linear map at the disc (2 × 2, quarter turns
  // and flips included), which is exact enough over one spot
  const offs = new Map(live.map(({ s }) => [s, placed(s, g).o]));
  live.forEach(({ s, x, y }, k) => {
    const p = placed({ ...s, x, y, sx: s.sx + x - s.x, sy: s.sy + y - s.y }, g), o = /** @type {number[]} */ (offs.get(s));
    let off;
    if (s.path) {
      const e = 1e-3, a = fromUpright(g, (x + e) * uw, y * uw), b = fromUpright(g, x * uw, (y + e) * uw);
      const J = [(a[0] - p.c[0]) / e, (b[0] - p.c[0]) / e, (a[1] - p.c[1]) / e, (b[1] - p.c[1]) / e], det = J[0] * J[3] - J[1] * J[2] || 1e-12;
      off = (/** @type {number} */ px, /** @type {number} */ py) => { const dx = px - p.c[0], dy = py - p.c[1]; return onStroke(s, x + (J[3] * dx - J[1] * dy) / det, y + (-J[2] * dx + J[0] * dy) / det); };
    }
    const f = s.tool === 'Clone' ? Array.from({ length: 6 }, () => [0, 0, 0, 0]) : fit(img, cell, p.c, p.r, o, off).rows;
    out.set([p.c[0], p.c[1], p.r, 0.02 + 0.6 * Math.min(1, Math.max(0, s.feather)),   // the outer share of the radius that fades out: at most 0.62, so the middle is always fully replaced
      o[0], o[1], strokeOpacity(s), 0, ...f.flat()], 4 + k * ROWS * 4);
  });
  return out;
}
/** A disc's opacity: a circle's own; along a stroke, where about three discs overlap and each mixes in turn, the share
 * that gives the stroke its opacity where they overlap (1 − (1 − o)^(1/3)), so a stroke at 50 % reads near 50 %. @param {Spot} s */
const strokeOpacity = (s) => { const o = Math.min(1, Math.max(0, s.opacity)); return s.path && s.path.length >= 4 && o < 1 ? 1 - (1 - o) ** (1 / 3) : o; };

/** How much structure a disc of the copy holds (mean squared step between neighbouring samples, in stops): a source on
 * an edge or a busy pattern would carry it into the spot. @param {any} img @param {number} cell @param {number[]} c @param {number} r */
function busy(img, cell, c, r) {
  let s = 0, n = 0;
  const lum = (/** @type {number} */ x, /** @type {number} */ y) => { const a = around(img, cell, x, y); return Math.log2(a[0] + a[1] + a[2] + 192); };
  for (let k = 0; k < 12; k++) for (const f of [0.35, 0.75]) {
    const t = (k / 12) * 2 * Math.PI, x = c[0] + f * r * Math.cos(t), y = c[1] + f * r * Math.sin(t), v = lum(x, y);
    s += (v - lum(x + 0.3 * r, y)) ** 2 + (v - lum(x, y + 0.3 * r)) ** 2; n += 2;
  }
  return s / n;
}
/** Where to take a spot's replacement from: of 32 directions at three distances (four for Remove, further out), the
 * place whose surroundings are most like the spot's own once brightness and colour are allowed for (`fit`), that holds
 * little structure of its own (`busy`: an edge or a pattern in the source would come into the spot), that is not
 * another spot or another spot's source (a repeat: the same patch twice is what the eye finds), nearer and less changed
 * winning a tie. Returns its centre in mask units. @param {{ x: number, y: number, r: number, path?: number[] }} s
 * @param {import('./warp.js').Geo} g @param {any} img @param {boolean} [wide] look further out too (Remove) @param {Spot[]} [others] the photo's other spots */
export function findSource(s, g, img, wide = false, others = []) {
  const sr = Math.max(s.r || 0, 1e-3);
  const uw = g.rot % 2 ? g.H : g.W, uh = g.rot % 2 ? g.W : g.H, cell = g.W / img.width, tall = uh / uw;
  let best = [s.x + 2.4 * sr, s.y], least = Infinity;
  // a stroke is moved whole: its extent decides how far is far enough
  const ext = s.path && s.path.length >= 4 ? Math.max(...discs(/** @type {Spot} */ ({ ...s, r: sr, sx: 0, sy: 0, tool: 'Heal', feather: 0, opacity: 1 })).map(([x, y]) => Math.hypot(x - s.x, y - s.y))) : 0;
  const taken = others.filter((o) => o !== s).flatMap((o) => [[o.x, o.y, o.r], [o.sx, o.sy, o.r]]);
  for (const far of wide ? [2.3, 3.2, 4.5, 6] : [2.3, 3.2, 4.5]) for (let k = 0; k < 32; k++) {
    const a = (k / 32) * 2 * Math.PI, d = far * sr + (ext ? ext + sr : 0), sx = s.x + d * Math.cos(a), sy = s.y + d * Math.sin(a);
    if (sx < sr || sy < sr || sx > 1 - sr || sy > tall - sr) continue;
    if (ext && /** @type {number[]} */ (s.path).some((v, i) => (i % 2 ? v + sy - s.y < sr || v + sy - s.y > tall - sr : v + sx - s.x < sr || v + sx - s.x > 1 - sr))) continue;   // the whole stroke's source in the picture
    const p = placed({ ...s, r: sr, sx, sy }, g), f = fit(img, cell, p.c, p.r, p.o), src = [p.c[0] + p.o[0], p.c[1] + p.o[1]];
    const repeat = taken.reduce((m, [x, y, r]) => Math.max(m, Math.max(0, 1 - Math.hypot(sx - x, sy - y) / (sr + r))), 0);
    const score = f.miss + 0.6 * busy(img, cell, src, p.r) + 0.02 * f.lift + 0.002 * far + 0.5 * repeat;
    if (score < least) { least = score; best = [sx, sy]; }
  }
  return best;
}
