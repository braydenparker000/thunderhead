// Remove at full size (engine/seg/detail.js): LaMa fills at 512, so a full-size crop's fill made large again is smooth;
// its fine detail is put back from the photo round the hole, guided by the fill. On a synthetic photo (a clean sky over
// grainy ground, the hole across both), the filled ground has close to the ground's own grain, the filled sky stays
// clean, and the fill's colours (its low part) are kept. No browser, no model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detail, blur, mulberry } from '../frontend/lab/engine/seg/detail.js';

test('the detail put back matches the grain round the hole, keeps a clean sky clean and the fill\'s colours', () => {
  const w = 900, h = 700, n = w * h, rnd = mulberry(7), pic = new Float32Array(3 * n), hole = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, sky = y < 300, g = sky ? 0 : (rnd() - 0.5) * 60 + 20 * Math.sin(x / 3);
    pic[i] = (sky ? 120 : 60) + g; pic[n + i] = (sky ? 170 : 120) + g; pic[2 * n + i] = (sky ? 230 : 40) + g;
  }
  for (let y = 200; y < 500; y++) for (let x = 300; x < 600; x++) hole[y * w + x] = 1;
  const coarse = new Float32Array(3 * n);   // the fill as LaMa makes it at 512 and it is made large: the truth, blurred
  for (let k = 0; k < 3; k++) coarse.set(blur(pic.subarray(k * n, (k + 1) * n), w, h, 2), k * n);
  const out = detail(pic, hole, coarse, w, h, w / 512);
  const grain = (/** @type {Float32Array} */ a, x0, y0) => { const b = blur(a.subarray(0, n), w, h, 2); let s = 0, c = 0; for (let y = y0; y < y0 + 60; y++) for (let x = x0; x < x0 + 60; x++) { s += (a[y * w + x] - b[y * w + x]) ** 2; c++; } return Math.sqrt(s / c); };
  const truth = grain(pic, 420, 400), smooth = grain(coarse, 420, 400), got = grain(out, 420, 400);
  assert.ok(smooth < 0.3 * truth, `the enlarged fill is smooth (${smooth.toFixed(1)} of ${truth.toFixed(1)})`);
  assert.ok(got > 0.75 * truth && got < 1.25 * truth, `the ground's grain is back: ${got.toFixed(1)} of ${truth.toFixed(1)}`);
  assert.ok(grain(out, 420, 220) < 1, 'the sky in the hole stays clean');
  let m = 0; for (let y = 400; y < 480; y++) for (let x = 340; x < 560; x++) m += out[y * w + x];
  assert.ok(Math.abs(m / (80 * 220) - 60) < 3, `the ground's colour is kept: ${(m / (80 * 220)).toFixed(1)}`);
  for (let i = 0; i < n; i += 997) if (!hole[i]) assert.equal(out[i], pic[i], 'outside the hole, the photo');
});
