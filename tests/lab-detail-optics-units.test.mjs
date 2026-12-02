// Process 3's detail and optics parts without a GPU (EDITOR-ARCHITECTURE §9.2): the wavelet levels' thresholds follow
// Luminance and Contrast and are off at Luminance 0; the photo's own noise is the sensor's at its ISO where the file has
// none; the Lens profile and Chromatic aberration switches take the lens's parts away, and with the fringe off on a scene
// the demosaic aligned the warp is given the table that puts it back; the warp's Lanczos bit rides on the fine mode only.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { waveRow, BANDS, EDGE } = await import('../frontend/lab/engine/denoise-wave.js');
const { photoNoise, sensorNoise } = await import('../frontend/lab/engine/noise-fit.js');
const { trimLens, N } = await import('../frontend/lab/engine/lens.js');
const { geometry, warpUniform } = await import('../frontend/lab/engine/warp.js');

test('wavelet thresholds: Luminance × each level, Contrast keeps more, none at Luminance 0', () => {
  assert.deepEqual(waveRow(0, 0), [0, 0, 0, EDGE]);
  const a = waveRow(1, 0), b = waveRow(1, 1);
  assert.deepEqual(a.slice(0, 3), BANDS);
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(b[i] - 0.15 * BANDS[i]) < 1e-9, 'Contrast 100 leaves 15 %');
});

test('the photo\'s noise: its file\'s, else the sensor\'s at its ISO and DR, one for all three colours', () => {
  const own = { a: [1, 2, 3], b: [4, 5, 6] };
  assert.equal(photoNoise({ noise: own }), own);
  const n = photoNoise({ iso: 6400 }), s = sensorNoise(6400);
  assert.deepEqual(n, { a: [s.a, s.a, s.a], b: [s.b, s.b, s.b] });
  assert.ok(Math.abs(photoNoise({ iso: 6400, dr: 200 }).a[0] - sensorNoise(3200).a) < 1e-12, 'DR200 is a stop less gain');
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
