// The render graph's budget (frontend/lab/engine/graph/budget.js, §1.6 "Budget"): one limit, the network's working set
// left free of what the graph keeps and the rest one room no part is refused in beside idle bytes; a take that does not
// fit asks the others to let go; the network's room reserved (on a small phone by shrinking the caches while it runs),
// refused (NoRoom: the caller degrades) when pinned tiles leave too little; a lower budget (an OOM) shrinks what is
// held; a hidden page gives everything unpinned back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plan, createBudget, NoRoom, LEAST, NET, KEEP } from '../frontend/lab/engine/graph/budget.js';
import { pool, residents, Pins } from '../frontend/lab/engine/graph/cache.js';
import { cpuBackend } from '../frontend/lab/engine/graph/cpu.js';
import { memory } from '../frontend/lab/engine/gpu-memory.js';

const MB = 1 << 20;

test('one limit: the network\'s room is left free and the rest is the graph\'s; the sizes are to plan by', () => {
  const s = plan(480 * MB), l = plan(900 * MB);
  assert.deepEqual([s.room, s.starfish, l.room, l.starfish].map((b) => b / MB), [270, 210, 690, 210]);
  assert.equal(NET, 210 * MB); assert.equal(KEEP, 270 * MB);
  for (const p of [s, l]) {
    assert.equal(p.resident + p.n1 + p.n2 + p.picture + p.scratch, p.room, 'the sizes are the room, cut up');
    for (const k of ['n1', 'n2', 'picture', 'scratch']) assert.ok(p[k] >= LEAST[k]);
  }
  assert.ok(s.scratch >= 20 * MB, 'a 17.7 MB settled Fit view whole, on the 4 GB phone');
  // a phone that learnt less after an out-of-memory keeps KEEP and leaves the network what is left
  assert.deepEqual([plan(300 * MB).room, plan(300 * MB).starfish].map((b) => b / MB), [270, 30]);
  const tiny = plan(24 * MB);
  assert.deepEqual([tiny.room, tiny.starfish], [24 * MB, 0]);
  assert.equal(tiny.n1, LEAST.n1); assert.equal(tiny.scratch, LEAST.scratch);
  // the page's own: from gpu-memory.js (4 GB by default where the phone says nothing)
  assert.equal(plan().limit, memory.budget);
});

test('no part is refused beside idle room: a take fails only when the whole does not fit, and may ask the others to let go', () => {
  // (the phone, 2026-12: 76 MB refused the residents at 239 of their 280 MB with 345 of 900 MB held in all)
  const b = createBudget({ limit: 900 * MB });
  assert.ok(b.take('resident', 239 * MB)); assert.ok(b.take('n1', 106 * MB));
  assert.equal(b.short('resident', 76 * MB), 0); assert.ok(b.take('resident', 76 * MB));
  assert.equal(b.capOf('picture'), Infinity);
  assert.ok(b.take('picture', 269 * MB), 'to the room: 690 MB');
  assert.equal(b.take('scratch', MB), false, 'the network\'s 210 MB stay free');
  assert.deepEqual([b.stats.refused, b.stats.refusedBy.limit, b.stats.taken / MB], [1, 1, 690]);
  let held = 106 * MB;
  b.shrinker('n1', (bytes) => { const f = Math.min(bytes, held); held -= f; b.give('n1', f); return f; });
  assert.equal(b.short('scratch', 8 * MB), 8 * MB);
  assert.ok(b.take('scratch', 8 * MB, { evict: true }), 'the cold tiles of another part make the room');
  assert.deepEqual([b.usedBy('n1') / MB, b.stats.taken / MB], [98, 690]);
});

test('the network\'s reservation: the room left free is its own; a phone with less shrinks the caches while it runs', async () => {
  const b = createBudget({ limit: 900 * MB });
  assert.ok(b.take('resident', 690 * MB));
  const free = await b.reserve(NET, 'Anvil');
  assert.equal(b.stats.total, 900 * MB); free(); assert.equal(b.stats.reserved, 0);
  const c = createBudget({ limit: 300 * MB });
  let held = 200 * MB;
  c.shrinker('n1', (bytes) => { const f = Math.min(bytes, held); held -= f; c.give('n1', f); return f; });
  assert.ok(c.take('n1', 200 * MB));
  const free2 = await c.reserve(NET, 'Anvil');
  assert.deepEqual([c.usedBy('n1') / MB, c.stats.total / MB], [90, 300]);
  assert.equal(c.take('scratch', MB), false, 'nothing more is kept while it runs');
  free2(); assert.ok(c.take('scratch', MB));
});

test('a hidden page: every chunk nothing holds goes, what a job holds stays', () => {
  const be = cpuBackend(), b = createBudget({ limit: 480 * MB }), p = pool(be, 'n1', { size: 240, words: 2 }, b), held = new Pins(), r = { x: 0, y: 0, w: 240, h: 240 };
  for (let k = 0; k < 40; k++) { const pins = k < 3 ? held : new Pins(); p.ready(p.make(`t${k}`, `b${k}`, r, pins)); if (k >= 3) pins.release(); }
  const before = b.usedBy('n1');
  assert.ok(b.empty('the page is hidden') > 0); assert.ok(b.usedBy('n1') < before);
  for (let k = 0; k < 3; k++) assert.ok(p.has(`t${k}`), 'the pinned stay');
  assert.equal(p.has('t39'), false, 'a chunk of cold tiles: gone');
  held.release();
});

test('take and give: under each part\'s cap and the limit; nothing is taken when refused', () => {
  const b = createBudget({ limit: 100 * MB, caps: { n1: 10 * MB, resident: 50 * MB, n2: 50 * MB, scratch: 50 * MB } });
  assert.ok(b.take('n1', 8 * MB)); assert.equal(b.take('n1', 4 * MB), false, 'the cap');
  assert.ok(b.take('resident', 50 * MB)); assert.ok(b.take('n2', 40 * MB));
  assert.equal(b.take('scratch', 4 * MB), false, 'the limit'); assert.equal(b.stats.taken, 98 * MB);
  b.give('n2', 40 * MB); assert.ok(b.take('scratch', 4 * MB));
  assert.ok(b.stats.peak <= 100 * MB); assert.equal(b.stats.refused, 2);
});

test('a reservation shrinks cold pool tiles to make room; pinned tiles are never taken; too little left → NoRoom', async () => {
  const be = cpuBackend(), b = createBudget({ limit: 64 * MB, caps: { n1: 40 * MB } });
  const p = pool(be, 'n1', { size: 240, words: 2 }, b), held = new Pins();
  const r = { x: 0, y: 0, w: 240, h: 240 };
  for (let k = 0; k < 80; k++) { const pins = k < 10 ? held : new Pins(); p.ready(p.make(`t${k}`, `b${k}`, r, pins)); if (k >= 10) pins.release(); }
  const before = b.stats.taken;
  assert.ok(before >= 30 * MB);
  const give = await b.reserve(40 * MB, 'Starfish');
  assert.ok(b.stats.total <= 64 * MB, 'never over the limit'); assert.ok(b.stats.taken < before);
  for (let k = 0; k < 10; k++) assert.ok(p.has(`t${k}`), 'the pinned stay');
  await assert.rejects(b.reserve(40 * MB, 'Starfish again'), NoRoom, 'two do not fit');
  give(); give();
  assert.equal(b.stats.reserved, 0);
  await assert.rejects(b.reserve(63 * MB, 'with ten pinned tiles held'), NoRoom);
  held.release();
});

test('a lower limit (an OOM heard) shrinks what is held to the new caps; lower() comes down below what was held', () => {
  const be = cpuBackend(), b = createBudget({ limit: 480 * MB }), p = pool(be, 'n1', { size: 240, words: 2 }, b), r = { x: 0, y: 0, w: 240, h: 240 };
  for (let k = 0; k < 80; k++) { const pins = new Pins(); p.ready(p.make(`t${k}`, `b${k}`, r, pins)); pins.release(); }
  assert.ok(b.usedBy('n1') > 30 * MB);
  b.setLimit(200 * MB);
  assert.ok(b.usedBy('n1') <= b.caps.n1, 'within the smaller cap');
  const held = b.stats.total; b.lower();
  assert.ok(b.limit <= Math.max(held * 0.85, LEAST.n1 + LEAST.n2 + LEAST.picture + LEAST.scratch) + 1);
  assert.ok(b.stats.total <= b.limit);
});

test('a whole\'s own textures (the brush layers, the analysis maps: `job.keep`\'s bytes) are on the ledger and go with it', () => {
  const be = cpuBackend(), b = createBudget({ limit: 480 * MB, caps: { resident: 40 * MB } }), res = residents(be, b), pins = new Pins();
  const e = res.make('masks#1', 'masks', { x: 0, y: 0, w: 1, h: 1 }, 1, pins);
  res.extra(e, 22 * MB); res.ready(e);
  assert.ok(b.usedBy('resident') >= 22 * MB && b.stats.peaks.resident >= 22 * MB, 'counted');
  assert.throws(() => res.extra(e, 30 * MB), NoRoom, 'over the part: refused while pinned');
  pins.release(); res.drop('masks');
  assert.equal(b.usedBy('resident'), 0, 'given back with the whole');
});
