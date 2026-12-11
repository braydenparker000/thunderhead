// Regression tests for self-test metrics (frontend/lab/selftest/metrics.js) and truth scripts (gather.mjs, camera.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { diff, rough, seams, shrink3 } from '../frontend/lab/selftest/metrics.js';
import { colour } from '../scripts/truth/camera.mjs';

const REPO = fileURLToPath(new URL('../', import.meta.url));

test('seams() returns 0 on flat crops instead of dividing by 1e-9, and still catches real periodic seams', () => {
  const w = 128, h = 128, flat = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < flat.length; i += 4) { flat[i] = 200; flat[i + 1] = 200; flat[i + 2] = 200; flat[i + 3] = 255; }
  // tiny single-pixel rounding wiggle on one column: must not blow up to ~1e6
  flat[(10 * w + 32) * 4] = 201;
  assert.equal(seams({ data: flat, width: w, height: h }, 32).score, 0, 'flat crop has 0 seam score');

  // real periodic tile step every 32 px across the whole height: must score high
  const seamed = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = 100 + ((x >> 5) & 1) * 12;
    const i = (y * w + x) * 4;
    seamed[i] = v; seamed[i + 1] = v; seamed[i + 2] = v; seamed[i + 3] = 255;
  }
  assert.ok(seams({ data: seamed, width: w, height: h }, 32).score > 5, 'real periodic seam still triggers strongly');
});

test('gather.mjs exits 1 when given an empty folder with zero truth renders or harness results', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gather-empty-'));
  try {
    const r = spawnSync(process.execPath, ['scripts/truth/gather.mjs', dir], { cwd: REPO, encoding: 'utf8' });
    assert.equal(r.status, 1, 'empty truth gather must fail');
    assert.match(r.stdout, /no truth renders or harness results found/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('camera.mjs colour() reports highlight ceiling gap when ours caps at 239 while camera hits 255', () => {
  const n = 20, ours = new Uint8ClampedArray(n * 4), cam = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const mid = i < 15;
    const ov = mid ? 128 : 239, cv = mid ? 128 : 255;
    ours[o] = ov; ours[o + 1] = ov; ours[o + 2] = ov; ours[o + 3] = 255;
    cam[o] = cv; cam[o + 1] = cv; cam[o + 2] = cv; cam[o + 3] = 255;
  }
  const c = colour(ours, cam);
  assert.equal(c.hiOursMax, 239);
  assert.equal(c.hiCamMax, 255);
  assert.ok(c.hiMean > 1, `highlight delta is reported (got ${c.hiMean})`);
  assert.ok(c.p95 > 1, `p95 includes highlight mismatch (got ${c.p95})`);
});

test('shrink3 is the mean of each 3 x 3 square in linear light, and rough the luminance left after a 3 x 3 mean', () => {
  const flat = { data: new Uint8ClampedArray(9 * 9 * 4).fill(120), width: 9, height: 9 };
  const s = shrink3(flat);
  assert.equal(s.width, 3); assert.equal(s.height, 3); assert.equal(s.data[0], 120); assert.equal(s.data[3], 255);
  assert.equal(rough(flat), 0);
  assert.equal(diff(s, { data: new Uint8ClampedArray(3 * 3 * 4).fill(120), width: 3, height: 3 }).mean, 0);
  // a checker of black and white is brighter than their mid value when averaged as light
  const chk = { data: new Uint8ClampedArray(6 * 6 * 4), width: 6, height: 6 };
  for (let p = 0; p < 36; p++) chk.data.fill(((p % 6) + Math.floor(p / 6)) % 2 ? 255 : 0, p * 4, p * 4 + 4);
  const c = shrink3(chk);
  assert.ok(c.data[0] > 160 && c.data[0] < 200, `a 4:5 or 5:4 mix of black and white, as light: ${c.data[0]}`);
  assert.ok(rough(chk) > 50);
});
