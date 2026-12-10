// The render graph's caches (frontend/lab/engine/graph/cache.js, §1.6): slots in chunks under the budget, LRU within
// cold and warm, pinned tiles never evicted, NoRoom when everything is pinned, chunks given back under pressure, a
// device loss drops everything at once (the generation moves on), drafts' last-made lookup, residents and scratch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pool, residents, arena, Pins } from '../frontend/lab/engine/graph/cache.js';
import { createBudget, NoRoom } from '../frontend/lab/engine/graph/budget.js';
import { cpuBackend } from '../frontend/lab/engine/graph/cpu.js';

const MB = 1 << 20, TILE = { size: 240, words: 2 }, SLOT = 240 * 240 * 8;   // 460 800 bytes, an N1 tile
const rect = { x: 0, y: 0, w: 240, h: 240 };
/** A pool of `slots` N1 tiles in chunks of `per`. */
function setup(slots, per = 2) {
  const be = cpuBackend(), budget = createBudget({ limit: 1024 * MB, caps: { n1: slots * SLOT, resident: 10 * MB, scratch: 4 * MB } });
  // (a chunk is a quarter of the cap: force `per` slots a chunk by the cap)
  const p = pool(be, 'n1', TILE, budget);
  return { be, budget, p, per: p.perChunk };
}
const fill = (p, key, pins = new Pins()) => { const e = p.make(key, `base/${key}`, rect, pins); p.ready(e); return { e, pins }; };

test('slots come a chunk at a time under the part\'s cap; slots start on 256 bytes; memory is the backend\'s', () => {
  const { be, budget, p } = setup(8);
  assert.equal(p.slotBytes % 256, 0); assert.equal(p.perChunk, 2, 'a quarter of 8 slots');
  const a = fill(p, 'a'), b = fill(p, 'b'); a.pins.release(); b.pins.release();
  assert.equal(p.stats.chunks, 1); assert.equal(budget.usedBy('n1'), p.chunkBytes); assert.equal(be.live, p.chunkBytes);
  assert.equal(b.e.surface.offset, p.slotBytes * b.e.slot);
  fill(p, 'c').pins.release();
  assert.equal(p.stats.chunks, 2);
  assert.equal(p.get('a')?.surface.store, a.e.surface.store, 'found again by key');
  assert.equal(p.get('zz'), null);
});

test('LRU: the least recently used unpinned slot goes first; a touch keeps it', () => {
  const { p } = setup(4);
  for (const k of ['a', 'b', 'c', 'd']) fill(p, k).pins.release();
  p.get('a');   // a is used again: b is now the oldest
  fill(p, 'e').pins.release();
  assert.equal(p.has('b'), false); assert.ok(p.has('a') && p.has('c') && p.has('d') && p.has('e'));
  assert.equal(p.stats.evicted, 1);
});

test('a pinned tile is never evicted; when every slot is pinned a new one is refused (NoRoom), never a pinned one taken', () => {
  const { p } = setup(4), held = new Pins();
  for (const k of ['a', 'b', 'c']) fill(p, k, held);
  fill(p, 'd').pins.release();
  fill(p, 'e').pins.release();   // d goes, a–c are pinned
  assert.ok(p.has('a') && p.has('b') && p.has('c') && p.has('e')); assert.equal(p.has('d'), false);
  const e2 = new Pins(); p.pin(/** @type {any} */ (p.get('e')), e2);
  assert.throws(() => fill(p, 'f'), NoRoom);
  assert.ok(['a', 'b', 'c', 'e'].every((k) => p.has(k)), 'all four still there');
  held.release(); e2.release();
  fill(p, 'f').pins.release();
  assert.equal(p.stats.pinned, 0);
});

test('two jobs may pin one tile: it stays until both let go', () => {
  const { p } = setup(2), one = new Pins(), two = new Pins();
  fill(p, 'a', one); p.pin(/** @type {any} */ (p.get('a')), two);
  fill(p, 'b').pins.release();
  one.release();
  fill(p, 'c').pins.release();   // b goes (a still pinned by two)
  assert.ok(p.has('a')); assert.equal(p.has('b'), false);
  two.release(); fill(p, 'd').pins.release();
  assert.equal(p.has('a'), false, 'now it may go');
});

test('warm tiles (on screen lately) are evicted after cold ones', () => {
  const { p } = setup(4);
  for (const k of ['a', 'b', 'c', 'd']) fill(p, k).pins.release();
  p.warm(['a', 'b']);
  const held = new Pins();
  fill(p, 'e', held); fill(p, 'f', held);
  assert.ok(p.has('a') && p.has('b'), 'the warm, though older, stay'); assert.equal(p.has('c') || p.has('d'), false);
  fill(p, 'g').pins.release();
  assert.equal(p.has('a'), false, 'once nothing cold is left, the oldest warm goes'); assert.ok(p.has('b'));
  held.release();
});

test('a slot being made is not found and not evicted; abandoned, it is free again', () => {
  const { p } = setup(2), pins = new Pins();
  const e = p.make('a', 'base/a', rect, pins);
  assert.equal(p.get('a'), null, 'not ready');
  pins.release();
  fill(p, 'b').pins.release();
  assert.throws(() => fill(p, 'c', new Pins()) && fill(p, 'd', new Pins()), NoRoom, 'the making one is not a victim');
  p.abandon(e);
  assert.equal(p.stats.entries <= 2, true);
});

test('shrink gives back whole chunks with nothing pinned, least recently used first; the budget hears it', () => {
  const { p, budget } = setup(8), held = new Pins();
  for (const k of ['a', 'b', 'c', 'd', 'e', 'f']) fill(p, k).pins.release();   // three chunks: [a b] [c d] [e f]
  p.pin(/** @type {any} */ (p.get('a')), held);   // chunk 1 pinned (and now most recently used)
  const before = budget.usedBy('n1'), freed = p.shrink(p.chunkBytes * 3);
  assert.equal(freed, p.chunkBytes * 2, 'two chunks; the pinned one stays');
  assert.equal(budget.usedBy('n1'), before - freed);
  assert.ok(p.has('a'));
  held.release();
});

test('a device loss drops everything at once: the generation moves on, old entries are never returned, the budget is given back', () => {
  const { p, budget } = setup(4), held = new Pins();
  const { e } = fill(p, 'a', held); fill(p, 'b').pins.release();
  const gen = p.gen;
  p.clear(true);
  assert.equal(p.gen, gen + 1); assert.equal(p.get('a'), null); assert.equal(p.has('b'), false);
  assert.equal(budget.usedBy('n1'), 0);
  p.ready(e);   // a job of the old generation finishing late changes nothing
  assert.equal(p.get('a'), null);
  held.release();
  fill(p, 'c').pins.release(); assert.ok(p.has('c'));
});

test('latest: the last tile made at a place whatever its key (a draft\'s stale reuse)', () => {
  const { p } = setup(4), pins = new Pins();
  p.ready(p.make('k1:0,0', 'photo/n@0:0,0', rect, pins));
  p.ready(p.make('k2:0,0', 'photo/n@0:0,0', rect, pins));
  assert.equal(p.latest('photo/n@0:0,0')?.key, 'k2:0,0');
  assert.equal(p.latest('photo/n@0:1,0'), null);
  pins.release();
});

test('residents: one store each under the resident part, LRU, pinned ones kept; a photo\'s let go together', () => {
  const be = cpuBackend(), budget = createBudget({ limit: 1024 * MB, caps: { resident: 3 * MB } }), r = residents(be, budget), pins = new Pins();
  const big = { x: 0, y: 0, w: 512, h: 512 };   // 1 MB at one word
  const a = r.make('a', 'p1/raw@0', big, 1, pins); r.ready(a);
  const mk = (k, base) => { const ps = new Pins(), e = r.make(k, base, big, 1, ps); r.ready(e); ps.release(); return e; };
  mk('b', 'p1/l1@1'); mk('c', 'p2/raw@0');
  mk('d', 'p2/l1@1');   // over 3 MB: b (oldest unpinned) goes, a is pinned
  assert.ok(r.get('a') && r.get('c') && r.get('d')); assert.equal(r.get('b'), null);
  assert.equal(budget.usedBy('resident'), 3 * MB);
  pins.release();
  r.drop('p2/');
  assert.equal(r.get('c'), null); assert.ok(r.get('a'));
  assert.throws(() => r.make('e', 'x', { x: 0, y: 0, w: 4096, h: 4096 }, 1, new Pins()), NoRoom);
});

test('scratch: reused by size class once let go, counted, trimmed under pressure', () => {
  const be = cpuBackend(), budget = createBudget({ limit: 1024 * MB, caps: { scratch: 4 * MB } }), s = arena(be, budget);
  const one = new Pins(), a = s.get(900_000, one);
  assert.equal(a.bytes, 1 * MB); assert.equal(budget.usedBy('scratch'), MB);
  one.release();
  const two = new Pins(), b = s.get(1_000_000, two);
  assert.equal(b, a, 'the same store again'); assert.equal(budget.usedBy('scratch'), MB);
  const c = s.get(2 * MB, two);
  assert.throws(() => s.get(2 * MB, two), NoRoom, 'over the part');
  two.release();
  assert.equal(budget.shrink(10 * MB, 'test'), 3 * MB, 'idle scratch is given back');
  assert.equal(budget.usedBy('scratch'), 0); assert.ok(c);
});

test('two pools in one part: one at the part\'s cap takes room from the other\'s unpinned tiles, never its pinned ones (the view\'s tiles and a check\'s, 2026-12-02)', () => {
  const be = cpuBackend(), budget = createBudget({ limit: 1024 * MB, caps: { n1: 4 * SLOT, resident: 10 * MB, scratch: 4 * MB } });
  const a = pool(be, 'n1', TILE, budget), b = pool(be, 'n1', { size: 240, words: 1 }, budget);
  for (const k of ['a', 'b', 'c', 'd']) fill(a, k).pins.release();
  assert.equal(budget.usedBy('n1'), 4 * SLOT, 'the first pool holds the whole part');
  const got = fill(b, 'x');
  assert.ok(b.has('x'), 'the second pool made its tile'); assert.ok(budget.usedBy('n1') <= 4 * SLOT, 'inside the part\'s cap');
  got.pins.release();
  const held = new Pins();
  const c2 = createBudget({ limit: 1024 * MB, caps: { n1: 4 * SLOT } }), p1 = pool(be, 'n1', TILE, c2), p2 = pool(be, 'n1', { size: 240, words: 1 }, c2);
  for (const k of ['a', 'b', 'c', 'd']) fill(p1, k, held);
  assert.throws(() => fill(p2, 'x'), NoRoom, 'pinned tiles are never taken');
  held.release();
});

test('residents.make refuses duplicate in-flight make and replaces unpinned entries without leaking budget', () => {
  const be = cpuBackend(), budget = createBudget({ limit: 1024 * MB, caps: { resident: 4 * MB } }), r = residents(be, budget);
  const big = { x: 0, y: 0, w: 512, h: 512 }, p1 = new Pins(), p2 = new Pins();
  const e1 = r.make('k1', 'p1/a@1', big, 1, p1);
  assert.throws(() => r.make('k1', 'p1/a@1', big, 1, p2), /being made twice/);
  r.ready(e1); p1.release();
  assert.equal(budget.usedBy('resident'), 1 * MB);
  const e2 = r.make('k1', 'p1/a@1', big, 1, p2); r.ready(e2); p2.release();
  assert.equal(budget.usedBy('resident'), 1 * MB, 'old entry freed instead of leaked');
  let destroyed = 0;
  const fakeBe = { alloc: (bytes) => ({ buffer: null, data: new Uint32Array(bytes / 4), bytes, destroy() { destroyed++; } }) };
  const r2 = residents(fakeBe, budget), p3 = new Pins();
  const e3 = r2.make('k2', 'p2/a@1', big, 1, p3); r2.ready(e3); p3.release();
  r2.close(true);
  assert.equal(destroyed, 0, 'close(true) unregisters shrinker without destroying lost GPU stores');
  assert.equal(budget.usedBy('resident'), 1 * MB);
});
