// The render graph's keys (frontend/lab/engine/graph/keys.js, docs/design/EDITOR-ARCHITECTURE.md §1.6): a canonical JSON
// of exactly the declared fields, FNV-1a 64 to 16 hex characters. The same value gives the same key in any key order,
// across sessions (fixed digests below: a change to them is a change to every cache key and every kept file's name);
// values that differ, however slightly, give different keys; a node's key moves with each of its parts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonical, fnv64, hashOf, nodeKey, tileKey } from '../frontend/lab/engine/graph/keys.js';

test('FNV-1a 64 is the published function (its test vectors), 16 lowercase hex characters', () => {
  assert.equal(fnv64(''), 'cbf29ce484222325');
  assert.equal(fnv64('a'), 'af63dc4c8601ec8c');
  assert.equal(fnv64('foobar'), '85944171f73967e8');
  assert.match(hashOf({ any: 'thing' }), /^[0-9a-f]{16}$/);
});

test('canonical: keys sorted at every depth, numbers shortest round-trip, −0 as 0, undefined dropped, typed arrays as arrays', () => {
  assert.equal(canonical({ b: 1, a: { d: [1, 2], c: 'x' } }), '{"a":{"c":"x","d":[1,2]},"b":1}');
  assert.equal(canonical({ a: 1, b: undefined }), '{"a":1}');
  assert.equal(canonical([1, undefined, null]), '[1,null,null]');
  assert.equal(canonical(-0), '0');
  assert.equal(canonical(0.1 + 0.2), '0.30000000000000004');
  assert.equal(canonical(1e21), '1e+21');
  assert.equal(canonical(new Float32Array([0.5, 1])), '[0.5,1]');
  assert.equal(canonical(new Uint16Array([7, 8])), '[7,8]');
  assert.equal(canonical(NaN), '"#NaN"');
  assert.equal(canonical(-Infinity), '"#-Infinity"');
  assert.equal(canonical(true), 'true');
  assert.throws(() => canonical({ f: () => 1 }), TypeError);
  assert.throws(() => canonical(new Map()), TypeError);
});

test('the same value in any key order is one key; stable across sessions (fixed digests)', () => {
  const a = { exposure: 0.5, tone: { contrast: 10, whites: -5 }, curve: [[0, 0], [0.5, 0.6], [1, 1]] };
  const b = { curve: [[0, 0], [0.5, 0.6], [1, 1]], tone: { whites: -5, contrast: 10 }, exposure: 0.5 };
  assert.equal(hashOf(a), hashOf(b));
  assert.equal(hashOf(a), fnv64('{"curve":[[0,0],[0.5,0.6],[1,1]],"exposure":0.5,"tone":{"contrast":10,"whites":-5}}'));
  // pinned: these must never change (keys name kept files and cache entries)
  assert.equal(hashOf({ exposure: 0.5 }), fnv64('{"exposure":0.5}'));
  assert.equal(hashOf({ exposure: 0.5 }), '18df0f04d30d922d');
  assert.equal(nodeKey('scene.l0', 'm2', null, { producer: 'classic2', level: 0 }, ['abc']), '479748304ea2fbcb');
  assert.equal(hashOf(-0), hashOf(0));
  assert.equal(hashOf({ a: 1, b: undefined }), hashOf({ a: 1 }));
});

test('values that differ give different keys: order of arrays, a float\'s last bit, types, null vs missing vs NaN', () => {
  const seen = new Map();
  const add = (v) => { const k = hashOf(v), c = canonical(v); if (seen.has(k)) assert.equal(seen.get(k), c, `collision: ${c} and ${seen.get(k)}`); seen.set(k, c); };
  const vals = [[1, 2], [2, 1], 0.3, 0.1 + 0.2, Math.fround(0.3), '1', 1, true, 'true', null, NaN, { a: null }, {}, { a: NaN }, [null], [], '', 0];
  for (const v of vals) add(v);
  assert.equal(seen.size, vals.length, 'every one distinct');
  // a sweep of slider-like values: no two of 200 000 collide
  for (let i = 0; i < 100_000; i++) { add({ exposure: i / 1000 }); add([i, -i]); }
  assert.equal(seen.size, vals.length + 200_000);
});

test('a node\'s key moves with its id, variant, process, each field and each input key, in order; a tile\'s with its place', () => {
  const base = nodeKey('develop', 'd2', null, { gain: 1 }, ['k1', 'k2']);
  const moved = [nodeKey('finish', 'd2', null, { gain: 1 }, ['k1', 'k2']), nodeKey('develop', 'd3', null, { gain: 1 }, ['k1', 'k2']),
    nodeKey('develop', 'd2', 2, { gain: 1 }, ['k1', 'k2']), nodeKey('develop', 'd2', null, { gain: 1.0000001 }, ['k1', 'k2']),
    nodeKey('develop', 'd2', null, { gain: 1 }, ['k2', 'k1']), nodeKey('develop', 'd2', null, { gain: 1 }, ['k1', 'k3'])];
  for (const m of moved) assert.notEqual(m, base);
  assert.equal(new Set(moved).size, moved.length);
  assert.equal(nodeKey('develop', 'd2', null, { gain: 1 }, ['k1', 'k2']), base, 'and is the same for the same parts');
  assert.notEqual(tileKey(base, 1, 2), tileKey(base, 2, 1));
  assert.notEqual(tileKey(base, -1, 0), tileKey(base, 1, 0));
});
