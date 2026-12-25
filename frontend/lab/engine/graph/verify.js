// @ts-check
// The graph's invariants as runnable checks (docs/design/EDITOR-ARCHITECTURE.md §1.10), the same functions in node tests,
// browser tests and on the phone's self-test page. Each returns a report and never throws for a failed invariant (a
// report says `ok: false`, where and by how much), so the self-test page can show it.
//
//  I2 `seamCheck`: a node over a rectangle made as one piece by the node itself, against the same rectangle made on
//     its own grid (its cached tiles) and cut other ways (odd sizes at odd offsets, so a pattern anchored on the
//     rectangle and not the grid shows), bit for bit. `deep` makes every node above it again for each piece too, so a
//     halo too small anywhere in the chain shows.
//  I1 `viewEqualsExport`: the develop output (D1 + D2) of the 100 % view and of the export of the same region at the
//     same tier, bit for bit; the encoded view within one level of the 16-bit export quantized to 8 bits.
//  I3 `levelsAgree`: thumbnail ≈ fitted ≈ the export downsampled, mean ΔE2000 ≤ 1.0 (each averaged in linear light
//     onto the thumbnail's pixels).
//  I5 `twice`: a request made again from nothing (no cache) is identical.
//  (I4, process stability against goldens, is the truth harness's; `deltaE` is here for it.)
import { Pins } from './cache.js';
import { fromLevel, tilesOf, SCALE } from './grid.js';

/** @typedef {import('./grid.js').Rect} Rect @typedef {import('./index.js').PhotoGraph} PhotoGraph @typedef {import('./index.js').Request} Request
 * @typedef {{ cut: string, ok: boolean, max: number, first?: { cell: Rect, x: number, y: number, whole: number, cut: number } }} Cut */

/** A node over a level rectangle, as words, made cell by cell (`cells`: the pieces; `fresh`: nothing from or into a cache).
 * @param {PhotoGraph} photo @param {Request & { node: string }} req @param {{ cells?: Rect[], fresh?: boolean }} [o] */
export async function collect(photo, req, o = {}) {
  const { eng, ev } = await photo.graph.current(req.tier), ticket = photo.graph.ticketOf(req);
  let out = new Uint32Array(0), at = /** @type {Rect} */ ({ x: 0, y: 0, w: 0, h: 0 }), words = 1, precision = '', key = '';
  await ev.evaluate({ node: req.node, ctx: photo.graph.ctxOf(req), region: req.region, ticket, order: 'rows', cells: o.cells, fresh: o.fresh },
    async (cell, srcs, p) => {
      const pins = new Pins();
      try {
        const s = { store: eng.arena.get(cell.w * cell.h * p.words * 4, pins), offset: 0, rect: cell, stride: cell.w, words: p.words };
        await eng.sched.submit(ticket, (enc) => eng.backend.gather(/** @type {any} */ (enc), s, cell, srcs, null));
        const got = await eng.backend.read(s), row = cell.w * words;
        for (let y = 0; y < cell.h; y++) out.set(got.subarray(y * row, (y + 1) * row), ((cell.y - at.y + y) * at.w + (cell.x - at.x)) * words);
      } finally { pins.release(); }
    },
    (p, r) => { at = r; words = p.words; precision = p.precision; key = p.key; out = new Uint32Array(r.w * r.h * p.words); });
  return { words: out, rect: at, per: words, precision, key };
}

/** Compares two word arrays of one rectangle: the largest difference and the first pixel that differs (and the cell it is in).
 * @param {Uint32Array} a @param {Uint32Array} b @param {Rect} rect @param {number} per @param {string} precision @param {Rect[]} cells */
function differ(a, b, rect, per, precision, cells) {
  const fa = precision === 'f32' ? new Float32Array(a.buffer, a.byteOffset, a.length) : null, fb = fa ? new Float32Array(b.buffer, b.byteOffset, b.length) : null;
  let max = 0, first = /** @type {Cut['first']} */ (undefined);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const d = fa && fb ? Math.abs(fa[i] - fb[i]) : Math.abs(a[i] - b[i]);
    max = Math.max(max, Number.isNaN(d) ? Infinity : d);
    if (!first) {
      const px = Math.floor(i / per), x = rect.x + (px % rect.w), y = rect.y + Math.floor(px / rect.w);
      first = { cell: cells.find((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h) || rect, x, y, whole: a[i], cut: b[i] };
    }
  }
  return { max, first };
}

/** I2 for one node: a rectangle (at `o.level`, the node's own coordinates) whole against cut many ways.
 * @param {PhotoGraph} photo @param {string} nodeId @param {Rect} rect
 * @param {{ edit?: any, level?: 0 | 1 | 2 | 3 | 4, tier?: import('./node.js').Tier, purpose?: import('./node.js').Purpose, output?: any, deep?: boolean, cuts?: { size: number, ox: number, oy: number }[] }} [o] */
export async function seamCheck(photo, nodeId, rect, o = {}) {
  const level = o.level ?? 0;
  const req = /** @type {Request & { node: string }} */ ({ node: nodeId, edit: o.edit ?? {}, region: fromLevel(rect, level), level, tier: o.tier ?? 'full', purpose: o.purpose ?? 'view', output: o.output, owner: 'verify' });
  const whole = await collect(photo, req, { cells: [rect], fresh: o.deep });
  const cuts = o.cuts || [{ size: 64, ox: 13, oy: 7 }, { size: 97, ox: 5, oy: 29 }, { size: 240, ox: 3, oy: 1 }, { size: 256, ox: 0, oy: 0 }, { size: 150, ox: 77, oy: 101 }];
  const out = /** @type {Cut[]} */ ([]);
  const own = await collect(photo, req, { fresh: o.deep });   // its own grid: cached tiles where it is cached
  out.push({ cut: o.deep ? 'own grid, fresh' : 'own grid', ok: false, ...differ(whole.words, own.words, whole.rect, whole.per, whole.precision, tilesOf(rect, { size: 256, ox: 0, oy: 0 })) });
  for (const c of cuts) {
    const cells = tilesOf(rect, { size: c.size, ox: c.ox, oy: c.oy });
    const got = await collect(photo, req, { cells, fresh: o.deep });
    out.push({ cut: `${c.size} px at (${c.ox}, ${c.oy})`, ok: false, ...differ(whole.words, got.words, whole.rect, whole.per, whole.precision, cells) });
  }
  for (const c of out) c.ok = c.max === 0;
  return { ok: out.every((c) => c.ok), node: nodeId, rect, level, cuts: out };
}

/** I1: the 100 % view against the export of the same region at a tier. `develop`: the node whose output is D1 + D2
 * ('finish'); `encode`: the sink (8-bit for the view, 16-bit for the export). @param {PhotoGraph} photo @param {any} edit
 * @param {Rect} rect L0 picture pixels @param {import('./node.js').Tier} tier @param {{ develop?: string, encode?: string }} [o] */
export async function viewEqualsExport(photo, edit, rect, tier, o = {}) {
  const develop = o.develop || 'finish', encode = o.encode || photo.sink;
  const as = (/** @type {'view' | 'export'} */ purpose, /** @type {string} */ node, /** @type {8 | 16} */ depth) => collect(photo, { node, edit, region: rect, level: 0, tier, purpose, owner: 'verify',
    output: { space: 'srgb', depth, dither: purpose === 'view' } });
  const [v, e] = [await as('view', develop, 8), await as('export', develop, 16)];
  const dev = differ(v.words, e.words, v.rect, v.per, v.precision, [v.rect]);
  const [v8, e16] = [await as('view', encode, 8), await as('export', encode, 16)];
  let most = 0, at = /** @type {{ x: number, y: number } | null} */ (null);
  const b = new Uint8Array(v8.words.buffer, v8.words.byteOffset, v8.words.byteLength), h = new Uint16Array(e16.words.buffer, e16.words.byteOffset, e16.words.length * 2);
  for (let p = 0; p < v8.rect.w * v8.rect.h; p++) for (let c = 0; c < 3; c++) {
    const d = Math.abs(b[p * 4 + c] - Math.round(h[p * 4 + c] / 257));
    if (d > most) { most = d; at = { x: v8.rect.x + (p % v8.rect.w), y: v8.rect.y + Math.floor(p / v8.rect.w) }; }
  }
  return { ok: dev.max === 0 && most <= 1, develop: { same: dev.max === 0, max: dev.max, first: dev.first }, encoded: { max: most, at } };
}

// ── colour differences (I3, and I4's goldens) ────────────────────────────────────────────────────────────────────────

const lin = (/** @type {number} */ v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const LIN = Float64Array.from({ length: 256 }, (_, i) => lin(i));
const enc = (/** @type {number} */ c) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
/** sRGB (8-bit numbers) → CIE Lab (D65). @param {number} r @param {number} g @param {number} b @returns {[number, number, number]} */
export function labOf(r, g, b) {
  const R = LIN[Math.round(r)] ?? lin(r), G = LIN[Math.round(g)] ?? lin(g), B = LIN[Math.round(b)] ?? lin(b);
  const f = (/** @type {number} */ t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const x = f((0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047), y = f(0.2126729 * R + 0.7151522 * G + 0.072175 * B), z = f((0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
/** CIEDE2000 between two Lab colours. @param {number[]} a @param {number[]} b */
export function de2000([L1, a1, b1], [L2, a2, b2]) {
  const rad = Math.PI / 180, C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2), Cm = (C1 + C2) / 2, G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const ap1 = a1 * (1 + G), ap2 = a2 * (1 + G), Cp1 = Math.hypot(ap1, b1), Cp2 = Math.hypot(ap2, b2);
  const hp = (/** @type {number} */ bb, /** @type {number} */ ap) => (bb === 0 && ap === 0 ? 0 : (Math.atan2(bb, ap) / rad + 360) % 360);
  const h1 = hp(b1, ap1), h2 = hp(b2, ap2), dL = L2 - L1, dC = Cp2 - Cp1;
  let dh = Cp1 * Cp2 === 0 ? 0 : h2 - h1; if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
  const dH = 2 * Math.sqrt(Cp1 * Cp2) * Math.sin((dh * rad) / 2), Lm = (L1 + L2) / 2, Cpm = (Cp1 + Cp2) / 2;
  let hm = h1 + h2; if (Cp1 * Cp2 !== 0) hm = Math.abs(h1 - h2) <= 180 ? hm / 2 : hm < 360 ? (hm + 360) / 2 : (hm - 360) / 2;
  const T = 1 - 0.17 * Math.cos((hm - 30) * rad) + 0.24 * Math.cos(2 * hm * rad) + 0.32 * Math.cos((3 * hm + 6) * rad) - 0.2 * Math.cos((4 * hm - 63) * rad);
  const SL = 1 + (0.015 * (Lm - 50) ** 2) / Math.sqrt(20 + (Lm - 50) ** 2), SC = 1 + 0.045 * Cpm, SH = 1 + 0.015 * Cpm * T;
  const RT = -2 * Math.sqrt(Cpm ** 7 / (Cpm ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((hm - 275) / 25) ** 2)) * rad);
  return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH));
}
/** Mean and max ΔE2000 between two RGBA8 pictures of one size. @param {ArrayLike<number>} a @param {ArrayLike<number>} b */
export function deltaE(a, b) {
  let sum = 0, max = 0; const n = Math.floor(a.length / 4);
  for (let p = 0; p < n; p++) { const d = de2000(labOf(a[p * 4], a[p * 4 + 1], a[p * 4 + 2]), labOf(b[p * 4], b[p * 4 + 1], b[p * 4 + 2])); sum += d; max = Math.max(max, d); }
  return { mean: n ? sum / n : 0, max };
}

/** RGBA8 words of a level rectangle averaged in linear light onto the L3 pixels they cover.
 * @param {Uint32Array} words @param {Rect} rect @param {number} level @param {number} W @param {number} H the L3 size */
function toL3(words, rect, level, W, H, acc = new Float64Array(W * H * 4)) {
  const f = SCALE[3] / SCALE[level], b = new Uint8Array(words.buffer, words.byteOffset, words.byteLength);
  for (let y = 0; y < rect.h; y++) for (let x = 0; x < rect.w; x++) {
    const X = Math.floor((rect.x + x) / f), Y = Math.floor((rect.y + y) / f); if (X >= W || Y >= H) continue;
    const i = (Y * W + X) * 4, p = (y * rect.w + x) * 4;
    acc[i] += LIN[b[p]]; acc[i + 1] += LIN[b[p + 1]]; acc[i + 2] += LIN[b[p + 2]]; acc[i + 3]++;
  }
  return acc;
}
const encode = (/** @type {Float64Array} */ acc) => Uint8ClampedArray.from({ length: acc.length }, (_, i) => (i % 4 === 3 ? 255 : enc(acc[i] / Math.max(1, acc[i - (i % 4) + 3]))));

/** I3: the thumbnail (L3, preview), the fitted view (`fitted` level, full) and the export (L0, full, made in bands)
 * agree within mean ΔE2000 `limit` once each is averaged onto the thumbnail's pixels. @param {PhotoGraph} photo @param {any} edit
 * @param {{ fitted?: 1 | 2, limit?: number, band?: number }} [o] */
export async function levelsAgree(photo, edit, o = {}) {
  const limit = o.limit ?? 1.0, out8 = { space: /** @type {'srgb'} */ ('srgb'), depth: /** @type {8} */ (8), dither: false };
  const [W, H] = photo.size(edit, 3), [w0, h0] = photo.size(edit, 0);
  const thumb = await photo.render({ edit, region: 'all', level: 3, tier: 'preview', purpose: 'thumb', output: out8 });
  const fit = await photo.render({ edit, region: 'all', level: o.fitted ?? 2, tier: 'full', purpose: 'view', output: out8 });
  const acc = new Float64Array(W * H * 4), band = o.band ?? SCALE[3] * 64;
  for (let y = 0; y < h0; y += band) {
    const r = await photo.render({ edit, region: { x: 0, y, w: w0, h: Math.min(band, h0 - y) }, level: 0, tier: 'full', purpose: 'export', output: out8 });
    toL3(r.words, r.rect, 0, W, H, acc);
  }
  const t = encode(toL3(thumb.words, thumb.rect, 3, W, H)), f = encode(toL3(fit.words, fit.rect, fit.level, W, H)), e = encode(acc);
  const pairs = { thumbFitted: deltaE(t, f), thumbExport: deltaE(t, e), fittedExport: deltaE(f, e) };
  return { ok: Object.values(pairs).every((p) => p.mean <= limit), limit, ...pairs };
}

/** I5: a request made twice, the second time from nothing, is identical. @param {PhotoGraph} photo @param {Request & { node?: string }} req */
export async function twice(photo, req) {
  const r = { ...req, node: req.node || photo.sink, owner: 'verify' };
  const a = await collect(photo, r), b = await collect(photo, r, { fresh: true });
  const d = differ(a.words, b.words, a.rect, a.per, a.precision, [a.rect]);
  return { ok: d.max === 0, same: d.max === 0, max: d.max, first: d.first };
}
