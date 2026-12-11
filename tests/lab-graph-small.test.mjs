// The small picture made by Anvil (frontend/lab/engine/graph/nodes/small.js): the copy every zoom below 100 % is drawn
// from, laid on the X-Trans pattern so the network can read it, each site told its own noise, and Anvil's answer then
// held to what the copy measured. The logic only: nothing here runs the network or draws a picture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { K, SITES, mosaicOfCopy, settle, smallBlocks, smallNoise, xtransAt } from '../frontend/lab/engine/graph/nodes/small.js';

const LAYOUT = '101121212010101121121101010212121101';   // (demosaic.js: the pattern at phase 0, six a row)

test('the pattern laid on the copy is the sensor\'s own, and each 3 × 3 cell holds 2 red, 5 green, 2 blue', () => {
  for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) assert.equal(xtransAt(x, y), +LAYOUT[(y % 6) * 6 + (x % 6)], `site ${x},${y}`);
  for (let cy = 0; cy < 4; cy++) for (let cx = 0; cx < 4; cx++) {
    const n = [0, 0, 0];
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) n[xtransAt(cx * 3 + i, cy * 3 + j)]++;
    assert.deepEqual(n, SITES);
  }
});

test('the mosaic keeps, at each pixel, the one colour the pattern has there; an even count of sites', () => {
  const w = 5, h = 3, copy = new Uint16Array(w * h * 4);
  for (let p = 0; p < w * h; p++) copy.set([1000 + p, 2000 + p, 3000 + p, 7], p * 4);
  const m = mosaicOfCopy(copy, w, h);
  assert.equal(m.length, 16);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) assert.equal(m[y * w + x], (xtransAt(x, y) + 1) * 1000 + y * w + x);
});

test('a pixel of the copy is told the noise of the mean of its sites', () => {
  const n = smallNoise({ a: [1e-4, 1e-4, 1e-4], b: [1e-6, 1e-6, 1e-6] });
  assert.deepEqual(n.a.map((v) => +(v * 1e4).toFixed(6)), [0.5, 0.2, 0.5]);
  assert.deepEqual(n.b.map((v) => +(v * 1e6).toFixed(6)), [0.5, 0.2, 0.5]);
});

test('a 40 MP photo\'s copy is six blocks, every pixel in exactly one, the middle first', () => {
  const w = 2575, h = 1717, bs = smallBlocks(w, h);
  assert.equal(bs.length, 6);
  assert.equal(bs.reduce((s, b) => s + b.w * b.h, 0), w * h);
  for (const b of bs) assert.ok(b.w <= 960 && b.h <= 960 && b.x % 960 === 0 && b.y % 960 === 0);
  const d = (b) => Math.hypot(b.x + b.w / 2 - w / 2, b.y + b.h / 2 - h / 2);
  for (let i = 1; i < bs.length; i++) assert.ok(d(bs[i - 1]) <= d(bs[i]));
});

/** One pixel settled: the copy measured `m`, Anvil answered `a`. */
function one(m, a, flags = 0) {
  const copy = new Uint16Array([...m, flags]), net = new Uint32Array([a[0] | (a[1] << 16), a[2]]), z = new Uint8Array(4);
  const told = { a: [2e-4, 2e-4, 2e-4], b: [4e-7, 4e-7, 4e-7] }, noise = smallNoise(told), unit = /** @type {[number, number]} */ ([told.a[1] / 5, told.b[1] / 5]);
  settle(copy, 1, { x: 0, y: 0, w: 1, h: 1 }, net, z, noise, unit, [2, 1, 1.6]);
  const spread = (c, v) => Math.sqrt(v * noise.a[c] * 65535 + noise.b[c] * 65535 * 65535);
  return { copy, z: z[0], spread, unit };
}

test('where Anvil is within the noise of the measurement, its answer is the picture', () => {
  const r = one([10000, 20000, 15000], [10100, 19950, 15080]);
  assert.deepEqual([...r.copy.subarray(0, 3)], [10100, 19950, 15080]);
  assert.equal(r.copy[3], 0, 'the clip flags are the decoder\'s, untouched');
  assert.ok(r.z >= 2 && r.z <= 254 && r.z !== 0);
});

test('where Anvil is further off than the noise explains, the measurement wins: no colour ends more than K spreads from it', () => {
  const m = [10000, 20000, 15000], a = [14000, 12000, 15000], r = one(m, a);
  for (let c = 0; c < 3; c++) {
    const lim = K * r.spread(c, a[c]);
    assert.ok(Math.abs(r.copy[c] - m[c]) <= lim + 1, `colour ${c}: ${r.copy[c]} is within ${lim.toFixed(1)} of ${m[c]}`);
  }
  assert.ok(Math.abs(r.copy[0] - m[0]) > 1 && r.copy[0] > m[0], 'red comes back from above, to the edge of the noise, not past it');
  assert.equal(r.copy[2], 15000);
});

test('what was taken of the brightness is kept: all of it put back gives the measured brightness again', () => {
  const m = [10000, 20000, 15000], r = one(m, [10150, 19900, 15100]);
  const lum = (p) => 0.25 * 2 * p[0] + 0.5 * p[1] + 0.25 * 1.6 * p[2], lc = lum(r.copy), sl = Math.sqrt(lc * r.unit[0] * 65535 + r.unit[1] * 65535 * 65535);
  const back = lc + ((r.z - 128) / 42) * sl;
  assert.ok(Math.abs(back - lum(m)) <= sl / 42 + 1, `${back.toFixed(1)} against ${lum(m).toFixed(1)}`);
});

test('a pixel the decoder marked clipped keeps what was measured, with nothing taken', () => {
  const r = one([65535, 60000, 30000], [50000, 50000, 50000], 1);
  assert.deepEqual([...r.copy], [65535, 60000, 30000, 1]);
  assert.equal(r.z, 128);
});

test('a block is settled where it lies in the copy, and nowhere else', () => {
  const w = 4, h = 3, copy = new Uint16Array(w * h * 4).fill(8000), z = new Uint8Array(w * h), b = { x: 2, y: 1, w: 2, h: 2 };
  for (let p = 0; p < w * h; p++) copy[p * 4 + 3] = 0;
  const net = new Uint32Array(b.w * b.h * 2); for (let i = 0; i < b.w * b.h; i++) { net[i * 2] = 8010 | (8010 << 16); net[i * 2 + 1] = 8010; }
  settle(copy, w, b, net, z, smallNoise({ a: [2e-4, 2e-4, 2e-4], b: [4e-7, 4e-7, 4e-7] }), [4e-5, 8e-8], [2, 1, 1.6]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const inside = x >= 2 && y >= 1, p = y * w + x;
    assert.equal(copy[p * 4], inside ? 8010 : 8000);
    assert.equal(z[p] !== 0, inside);
  }
});
