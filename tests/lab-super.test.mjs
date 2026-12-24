// Supercell (frontend/lab/engine/net-super*.js) without a GPU: its file, its layers, its numbers, how its layers are
// cut, its noise floor, and that with no release named nothing of it runs or is asked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromHalf, layersOf, packFold, packTiles, readSuper, rowsFor, toHalf } from '../frontend/lab/engine/net-super.js';
import { SUPERCELL } from '../frontend/lab/engine/net-super-pin.js';
import { fetchSuper, hasSuper, keptSuper } from '../frontend/lab/engine/net-super-store.js';
import { noiseFloor, sensorNoise } from '../frontend/lab/engine/noise-fit.js';
import { smallNoise } from '../frontend/lab/engine/graph/nodes/small.js';
import { v4Ours } from '../frontend/lab/engine/net-v4-bridge.js';
import { madeUp, superFile } from './helpers/super-net.mjs';

const LEAN = { c: [48, 96, 192], down: [1, 2], mid: 5, up: [1, 2] }, SMALL = { c: [16, 24], down: [1], mid: 1, up: [1], bend: 1 };

test('the lean shape is the one that was trained: 2.98 million numbers in its order', () => {
  const { layers, params } = layersOf(LEAN);
  assert.equal(params, 2_981_595);
  assert.deepEqual(layers.map((l) => `${l.kind}${l.scale}:${l.ci}>${l.co}`), ['start0:32>48', 'block0:48>48', 'fold0:192>96', 'block1:96>96', 'block1:96>96', 'fold1:384>192',
    ...Array(5).fill('block2:192>192'), 'unfold2:192>384', 'block1:96>96', 'block1:96>96', 'unfold1:96>192', 'block0:48>48', 'end0:48>27']);
});

test('a file is read whole or not at all', () => {
  const w = madeUp(SMALL), file = superFile(SMALL, (i) => w[i]), { shape, weights } = readSuper(file);
  assert.deepEqual([shape.c, shape.bend, weights.length], [SMALL.c, 1, w.length]);
  assert.ok(Math.abs(fromHalf(weights[100]) - w[100]) <= Math.abs(w[100]) * 2 ** -11 + 2 ** -25);
  assert.throws(() => readSuper(file.slice(0, file.byteLength - 2)), /numbers expected/);
  assert.throws(() => readSuper(new ArrayBuffer(8)), /not a network's file/);
  assert.throws(() => readSuper(new TextEncoder().encode('<!doctype html><title>Sign in</title>').buffer), /not a network's file/);
  for (const [head, why] of /** @type {const} */ ([[{ format: 'other' }, /shape/], [{ c: [12, 24] }, /shape/], [{ down: [1, 1] }, /shape/], [{ mid: 0 }, /shape/], [{ bend: 2 }, /kind/], [{ name: 'Anvil' }, /kind/], [{ params: 5 }, /numbers expected/]]))
    assert.throws(() => readSuper(superFile(SMALL, () => 0, head)), why);
});

test('half floats go to the nearest and back', () => {
  for (let h = 0; h < 31744; h += 7) assert.equal(toHalf(fromHalf(h)), h);
  for (const [v, want] of [[1, 15360], [-2, 49152], [65504, 31743], [1e6, 31744], [2 ** -24, 1], [2 ** -26, 0], [1 + 2 ** -11 + 2 ** -20, 15361]]) assert.equal(toHalf(v), want, String(v));
});

test('a layer at its 16 points and a fold are the same numbers in another order', () => {
  // Winograd's points of one weight alone, against the transform written out: G w Gᵀ
  const G = [[1, 0, 0], [0.5, 0.5, 0.5], [0.5, -0.5, 0.5], [0, 0, 1]], w = new Float32Array(12 * 8 * 9); w[(9 * 8 + 5) * 9 + 7] = 1;   // output 9, input 5, row 2, column 1
  const U = packTiles(w, 8, 12), step = 2 * 2 * 32;
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) assert.equal(U[(y * 4 + x) * step + ((1 * 2 + 1) * 2 + 0) * 16 + 1 * 4 + 1] + 0, G[y][2] * G[x][1] + 0);
  assert.equal(U.filter((v) => v !== 0).length, G.filter((g) => g[2]).length * G.filter((g) => g[1]).length);
  const f = Float32Array.from({ length: 32 * 24 }, (_, i) => i + 1), F = packFold(f, 32, 24);
  assert.equal(F.length, 3 * 2 * 128);
  const o = 13, i = 27;   // channel 6 of the finer picture (plane 1, its third), its bottom right pixel
  assert.equal(F[((1 * 2 + 1) * 4 + 3) * 2 * 16 + 16 + 2 * 4 + 1], f[o * 32 + i]);
});

test('a layer is cut in strips that cover it, few of them small', () => {
  for (const s of [32, 44, 88, 176, 352]) { const r = rowsFor(s, s), tall = s / 2; assert.ok(r >= 3 && r <= tall, `${s}: ${r}`); assert.ok(Math.ceil(tall / r) <= 44); }
});

test('no release is named: nothing is fetched, and the keys and the noise Anvil is told are as they were', async () => {
  assert.deepEqual(SUPERCELL, { release: '', sha256: '' });
  assert.deepEqual([await keptSuper(), await hasSuper(), await fetchSuper()], [null, false, false]);
  const own = sensorNoise(6400), told = { a: [own.a, own.a, own.a], b: [0, 0, 0], floor: noiseFloor(own) }, small = smallNoise(told);
  assert.ok(Math.abs(told.floor[1] / own.b - 0.7) < 1e-12);
  assert.deepEqual(small.b, [0, 0, 0]);   // (the floor is told beside it, for Supercell alone)
  assert.ok(small.floor && small.floor[1] < told.floor[1] && small.floor[1] > 0);
  assert.ok(!('floor' in smallNoise({ a: [1, 1, 1], b: [0, 0, 0] })));
  assert.match(readFileSync(new URL('../frontend/lab/engine/graph/nodes/scene.js', import.meta.url), 'utf8'), /superActive \? \{ v5: SUPERCELL\.release \} : v4Active \? \{ v4: 2 \}/);
});

test('only Anvil holds a site far above its noise to its measurement, unless a network asks for it', () => {
  assert.match(v4Ours('f16'), /let anchorScale = clamp\(1\.0 - d\.gain\.w, 0\.0, 1\.0\);/);
  assert.match(v4Ours('f16', 1056, false), /let anchorScale = 0\.0;/);
});
