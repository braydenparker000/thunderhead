// Supercell (frontend/lab/engine/net-super*.js) without a GPU: its file, its layers, its numbers, how its layers are
// cut, its noise floor, and that with no release named nothing of it runs or is asked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromHalf, layersOf, packFold, packKeep, packTiles, readSuper, rowsFor, toHalf } from '../frontend/lab/engine/net-super.js';
import { SUPERCELL } from '../frontend/lab/engine/net-super-pin.js';
import { enhances, fetchSuper, hasSuper, keptSuper, superId, superNow } from '../frontend/lab/engine/net-super-store.js';
import { noiseFloor, sensorNoise, toldNoise } from '../frontend/lab/engine/noise-fit.js';
import { madeBy, smallNoise } from '../frontend/lab/engine/graph/nodes/small.js';
import * as T from '../frontend/lab/engine/graph/which-net.js';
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
  for (const [head, why] of /** @type {const} */ ([[{ format: 'other' }, /shape/], [{ c: [12, 24] }, /shape/], [{ down: [1, 1] }, /shape/], [{ mid: 0 }, /shape/], [{ bend: 2 }, /kind/], [{ lastBend: 2 }, /kind/], [{ keep: 5 }, /kind/], [{ name: 'Anvil' }, /kind/], [{ params: 5 }, /numbers expected/]]))
    assert.throws(() => readSuper(superFile(SMALL, () => 0, head)), why);
  // with a second end (Enhance): both are there, or the file is no file
  const two = superFile({ ...SMALL, detail: 1 }, (i) => (i < w.length ? w[i] : 0.5)), both = readSuper(two);
  assert.deepEqual([both.weights.length, both.detail?.length, fromHalf(/** @type {Uint16Array} */ (both.detail)[7]), readSuper(file).detail ?? null], [w.length, w.length, 0.5, null]);
  assert.throws(() => readSuper(two.slice(0, two.byteLength - w.length * 2)), /numbers expected/);
  assert.throws(() => readSuper(superFile(SMALL, () => 0, { detail: 1 })), /numbers expected/, 'one promised and not there');
  assert.throws(() => readSuper(superFile({ ...SMALL, detail: 1 }, () => 0, { detail: 0 })), /numbers expected/, 'one there and not said');
});

test('a network whose last stage hands the measured numbers on: its gates, its kernels, and where they lie', () => {
  const kind = { ...SMALL, keep: 3 }, { layers, params } = layersOf(kind), [end, keep] = layers.slice(-2), w = madeUp(kind);
  assert.deepEqual([end.kind, end.co, keep.kind, keep.at + 36 * 3 * 3 * 25 + 3], ['end', 54, 'keep', params]);
  assert.equal(readSuper(superFile(kind, (i) => w[i])).shape.keep, 3);
  const p = 31, c = 2, j = 1, k = 17, one = new Float32Array(36 * 3 * 3 * 25); one[((p * 3 + c) * 3 + j) * 25 + k] = 5;
  const K = packKeep(one, [7, 8, 9], 3);
  assert.equal(K[((p * 25 + k) * 4 + j) * 4 + c], 5); assert.deepEqual([K.filter(Boolean).length, [...K.slice(36 * 25 * 16, 36 * 25 * 16 + 4)]], [4, [7, 8, 9, 0]]);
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

test('the release named is a whole name and fingerprint, and home asks for it; with none named nothing is fetched', async () => {
  const none = { release: '', sha256: '' };
  if (SUPERCELL.release) { assert.match(SUPERCELL.release, /^[a-z0-9][a-z0-9-]{0,31}$/); assert.match(SUPERCELL.sha256, /^[0-9a-f]{64}$/); } else assert.deepEqual(SUPERCELL, none);   // (none named: back to Anvil)
  assert.deepEqual([await keptSuper(none), await hasSuper(none), await fetchSuper(none), await enhances(none), superId(none)], [null, false, false, false, '']);
  assert.equal(await superNow(), '', 'named or not, until its file is on the phone another network runs');
  assert.deepEqual(readFileSync(new URL('../frontend/apps/home/boot.js', import.meta.url), 'utf8').match(/const NEXT_NET = (\w+);/)?.[1], String(Boolean(SUPERCELL.release)), 'home asks once a release is named, and only then');
  assert.equal(superId({ release: 'a-1', sha256: '0123456789abcdef' }), 'a-1.01234567');
});

test('a key names the network that runs', () => {
  T.forgetModel(); assert.deepEqual(T.netTag(), { v4: 2 });   // (Anvil's, as its kept blocks have been filed)
  T.noteModel({ isV4: true, modelName: 'Supercell' }); assert.deepEqual([Object.keys(T.netTag()), T.superActive, T.v4Active], [['v5'], true, true]);
  T.noteModel({ isV4: true, modelName: 'Anvil' }); assert.deepEqual([T.netTag(), T.superActive], [{ v4: 2 }, false]);
  T.noteModel({ isV3: true, modelName: 'V3' }); assert.deepEqual([T.netTag(), T.v4Active], [{ v3: 2 }, false]);
  T.forgetModel();
});

test('the read noise has a floor for Supercell, and its small picture is held to it; Anvil is told what it was', () => {
  const own = sensorNoise(6400), told = { a: [own.a, own.a, own.a], b: [0, own.b, 0], floor: noiseFloor(own) }, plain = { a: told.a, b: told.b };
  assert.ok(Math.abs(told.floor[1] / own.b - 0.7) < 1e-12);
  assert.equal(toldNoise(told, false), told); assert.equal(toldNoise(plain, true), plain);
  assert.deepEqual(toldNoise(told, true).b, [0.7 * own.b, own.b, 0.7 * own.b]);
  const S = () => /** @type {any} */ ({ noise: smallNoise({ ...told, b: [0, 0, 0] }), unit: [own.a / 5, 0] }), anvil = S(), next = S();
  madeBy(anvil, 'Anvil'); madeBy(next, 'Supercell');
  assert.deepEqual(anvil, S());
  assert.deepEqual([next.noise.b, next.unit], [[0.35 * own.b, 0.7 * own.b / 5, 0.35 * own.b], [own.a / 5, 0.7 * own.b / 5]]);
});

test('only Anvil holds a site far above its noise to its measurement, unless a network asks for it', () => {
  assert.match(v4Ours('f16'), /let anchorScale = clamp\(1\.0 - d\.gain\.w, 0\.0, 1\.0\);/);
  assert.match(v4Ours('f16', 1056, false), /let anchorScale = 0\.0;/);
});
