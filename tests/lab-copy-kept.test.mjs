// The kept editing copies' room on the phone (frontend/photos/app/copy-kept.js `surplus`): thirty 40 MP copies are over
// a gigabyte, so they are bounded by bytes as well as by count, tighter while the phone says little is left for the
// site; the newest always stays, and what stays is the most recent run (no older copy outlives a newer one let go).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { surplus } from '../frontend/photos/app/copy-kept.js';

const MB = 1 << 20, copies = (n, mb) => Array.from({ length: n }, (_, i) => /** @type {[string, number, number]} */ ([`p${i}.v2`, 1000 - i, mb * MB]));   // p0 the newest

test('kept copies: thirty by count, 1200 MB by room, 220 MB while under a gigabyte is left; the newest always stays', () => {
  assert.deepEqual(surplus(copies(30, 10), null), [], 'thirty small ones all stay');
  assert.deepEqual(surplus(copies(33, 10), null), ['p30.v2', 'p31.v2', 'p32.v2'], 'past thirty, the oldest go');
  assert.equal(surplus(copies(40, 35), 4096 * MB).length, 10, '35 MB each: 34 would fit 1200 MB, so thirty stay by count');
  assert.deepEqual(surplus(copies(30, 60), 4096 * MB), copies(30, 60).slice(20).map((c) => c[0]), '60 MB each: twenty fit 1200 MB');
  assert.deepEqual(surplus(copies(30, 60), 800 * MB), copies(30, 60).slice(3).map((c) => c[0]), 'little left on the phone: three fit 220 MB');
  assert.deepEqual(surplus(copies(1, 400), 100 * MB), [], 'the newest stays whatever its size');
  assert.deepEqual(surplus([['new.v2', 3, 200 * MB], ['mid.v2', 2, 40 * MB], ['old.v2', 1, 10 * MB]], 500 * MB), ['mid.v2', 'old.v2'], 'no older copy outlives a newer one let go');
  assert.deepEqual(surplus([['old.v2', 1, 10 * MB], ['new.v2', 3, 10 * MB], ['mid.v2', 2, 10 * MB]], null), [], 'in any order given');
});
