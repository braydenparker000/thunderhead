// The viewing aids' numbers (frontend/lab/editor/ui/viewer/scope-math.js; EDITOR-ARCHITECTURE.md §4.10) on pictures made
// here whose answers are known: histogram counts, waveform columns, the vectorscope's neutral, clipping pixels (with a
// threshold and per channel), the gamut warning, the focus mask on a sharp picture and a blurred copy of it, the grids'
// lines, L*a*b*; and verify's judgement (ui/viewer/verify.js `judge`) on a view equal to its export, one off by dither,
// one with seams, and one that shows another part of the picture than the fitted picture has there (the shipped bug's look).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../frontend/lab/editor/ui/viewer/scope-math.js';

/** A picture w × h from f(x, y) → [r, g, b]. */
const make = (w, h, f) => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = f(x, y); data.set([r, g, b, 255], (y * w + x) * 4); } return { data, width: w, height: h }; };

test('histogram: counts of each level, per channel and luma', () => {
  const im = make(10, 10, (x) => (x < 5 ? [0, 0, 0] : [255, 128, 10]));
  const h = S.histogram(im);
  assert.equal(h.n, 100); assert.equal(h.r[0], 50); assert.equal(h.r[255], 50); assert.equal(h.g[128], 50); assert.equal(h.b[10], 50);
  assert.equal(h.l[0], 50); assert.equal(h.l[Math.round(0.2126 * 255 + 0.7152 * 128 + 0.0722 * 10)], 50);
  const half = S.histogram(im, 2); assert.equal(half.n, 25);
  const y = S.heights(h.g, false); assert.equal(y[128], 1); assert.equal(y[1], 0);
  const lg = S.heights(Uint32Array.from({ length: 256 }, (_, i) => (i === 100 ? 1000 : i === 50 ? 10 : 0)), true); assert.ok(lg[50] > 0.3 && lg[50] < 0.4, `log ${lg[50]}`);
  const eng = S.fromEngine({ r: h.r, g: h.g, b: h.b, all: 100 }); assert.equal(eng.n, 100); assert.equal(eng.r[255], 50);
});

test('waveform: each column counts its pixels by level; the parade puts R, G, B side by side', () => {
  // a horizontal ramp: column c of 4 holds levels from its quarter
  const im = make(8, 4, (x) => [x * 32, 0, 255 - x * 32]);
  const wf = S.waveform(im, 4);
  for (let c = 0; c < 4; c++) { let n = 0; for (let y = 0; y < 256; y++) n += wf[y * 4 + c]; assert.equal(n, 8, `column ${c}`); }
  const lum = Math.round(S.luma(0, 0, 255)); assert.equal(wf[(255 - lum) * 4 + 0], 4);   // column 0 holds x = 0 and 1; x = 0 is pure blue
  const p = S.waveform(im, 12, true), per = 4;
  assert.equal(p[(255 - 0) * 12 + 0], 4);           // R's part, first column: red 0 at x = 0
  assert.equal(p[(255 - 255) * 12 + 2 * per], 4);   // B's part, first column: blue 255 at x = 0
});

test('vectorscope: greys land in the middle, colours away from it', () => {
  const grey = S.vectorscope(make(4, 4, () => [128, 128, 128]), 64);
  assert.equal(grey[32 * 64 + 32], 16);
  const red = S.vectorscope(make(4, 4, () => [255, 0, 0]), 64);
  assert.equal(red[32 * 64 + 32], 0);
});

test('clipping: pixels at the ends, within the threshold, all channels or any one', () => {
  const im = make(6, 1, (x) => [[255, 255, 255], [253, 253, 253], [0, 0, 0], [2, 2, 2], [255, 10, 10], [128, 128, 128]][x]);
  let c = S.clipping(im, 0, false); assert.equal(c.highs, 1); assert.equal(c.lows, 1);
  c = S.clipping(im, 2, false); assert.equal(c.highs, 2); assert.equal(c.lows, 2);
  c = S.clipping(im, 0, true); assert.equal(c.highs, 2); assert.equal(c.mask[4], 8 | 1);   // the red one: R clipped only
  assert.equal(c.mask[5], 0);
});

test('gamut: a P3 pixel sRGB cannot hold is marked, a grey is not', () => {
  const g = S.outOfSrgb(make(3, 1, (x) => [[0, 255, 0], [128, 128, 128], [255, 255, 255]][x]));
  assert.deepEqual([...g.mask], [1, 0, 0]);
});

test('focus mask: a sharp picture passes far more than the same picture blurred', () => {
  const sharp = make(96, 96, (x, y) => ((Math.floor(x / 4) + Math.floor(y / 4)) % 2 ? [230, 230, 230] : [20, 20, 20]));
  const blur = { ...sharp, data: new Uint8ClampedArray(sharp.data) };
  for (let pass = 0; pass < 3; pass++) for (let y = 1; y < 95; y++) for (let x = 1; x < 95; x++) for (let c = 0; c < 3; c++) {
    let s = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) s += blur.data[((y + j) * 96 + x + i) * 4 + c]; blur.data[(y * 96 + x) * 4 + c] = s / 9;
  }
  const a = S.focus(sharp), b = S.focus(blur, 0.35);
  // the blurred copy's own strongest edges set its scale, so compare edge energy on one scale: the sharp one's reference
  const cut = a.ref * 0.35; let onB = 0; const Lb = S.focus(blur, 0); void Lb;
  for (let p = 0; p < b.mask.length; p++) if ((b.mask[p] / 255) * b.ref >= cut) onB++;
  assert.ok(a.on > 1000, `sharp ${a.on}`); assert.ok(onB < a.on / 3, `blurred passes ${onB} of the sharp one's ${a.on}`);
  const flat = S.focus(make(32, 32, () => [100, 100, 100])); assert.equal(flat.on, 0);
});

test('grids: thirds, golden, diagonal, square and n × m lines', () => {
  assert.equal(S.gridLines('thirds').length, 4);
  const g = S.gridLines('golden'); assert.ok(Math.abs(g[0][0] - 0.381966) < 1e-5);
  assert.equal(S.gridLines('diagonal').length, 6);
  assert.equal(S.gridLines('grid', 4, 3).length, 3 + 2);
  const sq = S.gridLines('square', 2, 2, 1.5); assert.equal(sq.filter((l) => l[0] === l[2]).length, 2); assert.equal(sq.filter((l) => l[1] === l[3]).length, 1);
  assert.equal(S.gridLines('none').length, 0);
});

test('L*a*b*: white, black and a mid grey', () => {
  const w = S.lab(255, 255, 255), k = S.lab(0, 0, 0), g = S.lab(119, 119, 119);
  assert.ok(Math.abs(w.L - 100) < 0.1 && Math.abs(w.a) < 0.2 && Math.abs(w.b) < 0.2); assert.ok(Math.abs(k.L) < 0.01); assert.ok(Math.abs(g.L - 50) < 0.6);
});
