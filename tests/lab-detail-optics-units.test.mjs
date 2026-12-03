// Process 3's detail and optics parts without a GPU (EDITOR-ARCHITECTURE §9.2): the wavelet chain's strengths follow
// Luminance, Detail, Contrast and Color and change nothing at 0, and its clipped-aware way back meets the plain one where
// clipping no longer matters; the photo's own noise is the sensor's at its ISO (by its pixels' size) where the file has
// none; the Lens profile and Chromatic aberration switches take the lens's parts away, and with the fringe off on a scene
// the demosaic aligned the warp is given the table that puts it back; the warp's Lanczos bit rides on the fine mode only.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { waveRow, clipTable, KEEP, CHROMA } = await import('../frontend/lab/engine/denoise-wave.js');
const { photoNoise, sensorNoise } = await import('../frontend/lab/engine/noise-fit.js');
const { trimLens, N } = await import('../frontend/lab/engine/lens.js');
const { geometry, warpUniform } = await import('../frontend/lab/engine/warp.js');

test('wavelet chain: Luminance sets each level\'s k and the grain kept, Detail the fine levels, Contrast the coarse; 0 changes nothing', () => {
  const at = (/** @type {number} */ l, /** @type {number} */ c, d = 0.5, con = 0) => waveRow(l, c, { detail: d, contrast: con });
  const near = (/** @type {number[]} */ a, /** @type {number[]} */ b, /** @type {string} */ why) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-9, `${why}: ${a} vs ${b}`));
  near(at(0, 0), [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 0], 'all off: every level kept whole, colour untouched, the plain way back');
  near(at(1, 1), [1, 1, 1, 1, 1, KEEP[0], KEEP[1], 0, 0, 0, CHROMA, 1], 'the starts');
  near(at(1, 1, 1, 1).slice(0, 5), [0.5, 0.5, 0.15, 0.15, 0.15], 'Detail 100 halves the fine levels\' k, Contrast 100 leaves 15 % of the coarse');
  near(at(2, 0).slice(5, 10), [0, 0, 0, 0, 0], 'twice the start: no grain kept');
  near(at(0.5, 0).slice(5, 10), [0.65, 0.575, 0.5, 0.5, 0.5], 'half the start: more kept');
});

test('the clipped-aware way back: above the transform of 0, increasing, meeting the plain inverse at the table\'s top', () => {
  for (const beta of [0, 0.3, 1.2, 8]) {
    const F = clipTable(beta);
    assert.ok(F[0] > 2 * Math.sqrt(0.375 + beta), `β ${beta}: a clipped zero's mean transform is above the transform of 0`);
    for (let i = 1; i < F.length; i++) assert.ok(F[i] > F[i - 1], `β ${beta}: increasing at ${i}`);
    const h = 0.5 * F[F.length - 1]; assert.ok(Math.abs(h * h - 0.125 - beta - 64) < 0.05, `β ${beta}: meets (y/2)² − 1/8 − β at ν 64 (${h * h - 0.125 - beta})`);
  }
});

test('the photo\'s noise: its file\'s, else the sensor\'s at its ISO and DR, one for all three colours', () => {
  const own = { a: [1, 2, 3], b: [4, 5, 6] };
  assert.equal(photoNoise({ noise: own }), own);
  const n = photoNoise({ iso: 6400 }), s = sensorNoise(6400);
  assert.deepEqual(n, { a: [s.a, s.a, s.a], b: [s.b, s.b, s.b] });
  assert.ok(Math.abs(photoNoise({ iso: 6400, dr: 200 }).a[0] - sensorNoise(3200).a) < 1e-12, 'DR200 is a stop less gain');
  // a 26 MP X-Trans (X-T4: its own mosaic's fit is 0.64-0.67 of the 40 MP figure) by its pixels' area; a window says its frame's size
  const t4 = photoNoise({ iso: 6400, fullWidth: 6240, fullHeight: 4160 }).a[0] / s.a, win = photoNoise({ iso: 6400, fullWidth: 1152, fullHeight: 1152, crop: { fullWidth: 6240, fullHeight: 4160 } }).a[0] / s.a;
  assert.ok(t4 > 0.64 && t4 < 0.67 && Math.abs(win - t4) < 1e-9, `X-T4: ${t4}, its window ${win}`);
  // a photo that says nothing usable (the made-up photo's zeros, a NaN, no ISO): the sensor's, never a variance of 0
  for (const meta of [{ noise: { a: [0, 0, 0], b: [0, 0, 0] } }, { noise: { a: [NaN, 1, 1], b: [0, 0, 0] }, iso: 400 }, {}, { iso: 'x', dr: 0 }]) {
    const m = photoNoise(meta); assert.ok(m.a.every((x) => x > 0 && Number.isFinite(x)) && m.b.every((x) => x > 0), JSON.stringify(meta));
  }
});

const LENS = { knots: [0, 0.5, 1], dist: [0, -1, -3], red: [0, 0.0005, 0.001], blue: [0, -0.0004, -0.0008], vig: [100, 90, 70] };
const META = { fullWidth: 6000, fullHeight: 4000, orientation: 1, width: 2000, lens: LENS };

test('Lens profile and Chromatic aberration switches', () => {
  assert.equal(trimLens(LENS, true, true), LENS);
  const off = /** @type {any} */ (trimLens(LENS, false, true));
  assert.deepEqual([off.dist, off.vig, off.red], [[0, 0, 0], [100, 100, 100], LENS.red]);
  const noCa = /** @type {any} */ (trimLens(LENS, true, false));
  assert.deepEqual([noCa.red, noCa.blue, noCa.dist], [[0, 0, 0], [0, 0, 0], LENS.dist]);
  const on = geometry(META), plain = geometry(META, { profile: false, ca: false });
  assert.equal(on.unfringe, null, 'with the fringe on nothing to put back');
  for (let j = 0; j < N * 4; j += 4) assert.ok(Math.abs(plain.lens[j + 1] - 1) < 1e-3 && Math.abs(plain.lens[j + 3] - 1) < 1e-3, 'profile off: no bend, no gain');
  const g = geometry(META, { ca: false });
  assert.ok(g.unfringe, 'fringe off: a table that puts it back');
  const last = (N - 1) * 4, full = on.lens, u = /** @type {Float32Array} */ (g.unfringe);
  assert.ok(Math.abs(g.lens[last] - g.lens[last + 1]) < 1e-6, 'its own table moves red with green');
  assert.ok((u[last] - u[last + 1]) * (full[last] - full[last + 1]) < 0, 'the back table moves red the other way to the correction');
  // the uniform: aligned scenes take the back table and the per-colour mode; Lanczos adds 4 to a fine mode only
  const at = (/** @type {ArrayBuffer} */ b) => new Uint32Array(b)[38];
  const to = { x: 0, y: 0, scale: 1, w: 8, h: 8 };
  assert.equal(at(warpUniform(on, to, to, true, false, true)), 2);
  assert.equal(at(warpUniform(on, to, to, true, false, true, true)), 6);
  assert.equal(at(warpUniform(on, to, to, false, false, true, true)), 0, 'a draft stays bilinear');
  assert.equal(at(warpUniform(g, to, to, true, false, true, true)), 5, 'fringe off on an aligned scene: each colour from its own place');
  assert.ok(Math.abs(new Float32Array(warpUniform(g, to, to, true, false, true))[40 + last] - u[last]) < 1e-6);
});
