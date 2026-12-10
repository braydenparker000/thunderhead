// The render graph's budget (frontend/lab/engine/graph/budget.js, §1.6 "Budget"): the parts from the phone's budget
// (the 4 GB and 8 GB rows), scaled down together below them and never under one job's working set; every byte taken
// from a part under its cap and the limit; Starfish's room reserved by shrinking pools' unpinned tiles, refused
// (NoRoom: the caller degrades) when pinned tiles leave too little; a lower budget (an OOM) shrinks what is held.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plan, createBudget, NoRoom, LEAST, TABLE } from '../frontend/lab/engine/graph/budget.js';
import { pool, residents, Pins } from '../frontend/lab/engine/graph/cache.js';
import { cpuBackend } from '../frontend/lab/engine/graph/cpu.js';
import { memory } from '../frontend/lab/engine/gpu-memory.js';

const MB = 1 << 20;

test('the parts: the 4 GB row at 480 MB, the 8 GB row from 900 MB; Starfish fits beside the pools on both', () => {
  const s = plan(480 * MB), l = plan(900 * MB);
  assert.deepEqual([s.resident, s.n1, s.n2, s.picture, s.scratch].map((b) => b / MB), [177, 32, 18, 20, 20], 'rebalanced 2026-12-10: scratch 20 MB holds a 17.7 MB L1 Fit view whole, picture 20 MB holds 5x 4 MB tiles, 477 MB total <= 480 MB');
  assert.deepEqual([l.resident, l.n1, l.n2, l.picture, l.scratch].map((b) => b / MB), [280, 130, 80, 64, 136], 'the 8 GB row as rebalanced 2026-12-09 (the A35\'s report: picture 16 MB refused 46 times in selftest and 1,074 in editing; moved 48 MB from scratch 184 -> 136)');
  assert.equal(plan(720 * MB).resident, 177 * MB, 'below 900 MB (a phone that learnt less): the 4 GB row');
  assert.ok(s.scratch - LEAST.scratch >= 12 * MB, 'room above a Starfish block\'s 7.4 MB output and a 17.7 MB settled Fit view'); assert.equal(Math.floor(s.n2 / 460_800), 40, 'N2: 40 tiles of 460 KB');
  for (const p of [s, l]) assert.ok(p.resident + p.starfish + p.n1 + p.n2 + p.picture + p.scratch <= p.limit, 'resident + Starfish + pools within the limit');
  assert.equal(s.starfish, 210 * MB);
  assert.equal(Math.floor(s.n1 / 460_800), 72, 'N1: 72 tiles of 460 KB (4.5x LEAST)');
  // the page's own: from gpu-memory.js (4 GB by default where the phone says nothing)
  assert.equal(plan().limit, memory.budget);
});

test('below the 4 GB row the pools shrink together, never under one job\'s working set', () => {
  assert.equal(plan(300 * MB).n1, 32 * MB, 'room for the pools beside the resident: as the row');
  const p = plan(220 * MB);
  assert.ok(p.n1 < 32 * MB && p.n1 >= LEAST.n1); assert.ok(p.resident + p.n1 + p.n2 + p.picture + p.scratch <= 220 * MB);
  assert.ok(p.n1 < 32 * MB && p.n2 < 18 * MB && p.picture < 20 * MB && p.scratch < 20 * MB, 'together');
  const tiny = plan(24 * MB);
  for (const k of ['n1', 'n2', 'picture', 'scratch']) assert.equal(tiny[k], LEAST[k]);
  assert.ok(tiny.resident <= 24 * MB - LEAST.n1 - LEAST.n2 - LEAST.picture - LEAST.scratch);
  assert.ok(TABLE.small.n1 < TABLE.large.n1);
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

test('lending (the page\'s budget): past its share a part uses what the others leave unused, within twice its share and the shares\' sum; what is borrowed is the first to go', () => {
  // (the phone, 2026-12: 76 MB refused the residents at 239 of 280 MB with 345 of 900 MB held in all)
  const b = createBudget({ limit: 900 * MB, lend: true }), hard = createBudget({ limit: 900 * MB });
  for (const x of [b, hard]) { assert.ok(x.take('resident', 239 * MB)); assert.ok(x.take('n1', 106 * MB)); }
  assert.equal(hard.take('resident', 76 * MB), false, 'without lending: refused beside 555 MB of idle room');
  assert.equal(b.short('resident', 76 * MB), 0);
  assert.ok(b.take('resident', 76 * MB), 'lent');
  assert.deepEqual([b.stats.lent, b.stats.lentMost.resident / MB, b.stats.refused], [1, 35, 0]);
  // never past the shares' sum (the limit less Starfish's 210 MB): the most the graph holds is what it always could
  assert.ok(b.take('picture', 64 * MB)); assert.ok(b.take('scratch', 136 * MB)); assert.ok(b.take('n2', 60 * MB));
  assert.equal(b.stats.taken, 681 * MB);
  assert.equal(b.take('picture', 12 * MB), false, '693 MB would pass 690');
  assert.ok(b.take('picture', 8 * MB), '689 MB');
  // never more than twice its share
  const c = createBudget({ limit: 900 * MB, lend: true });
  assert.ok(c.take('picture', 128 * MB)); assert.equal(c.take('picture', 4 * MB), false);
  // a part's own share is kept for it: a borrower's unpinned bytes go first, before anything else is asked
  const d = createBudget({ limit: 280 * MB, caps: { resident: 100 * MB, n1: 100 * MB, n2: 50 * MB, picture: 25 * MB, scratch: 25 * MB, starfish: 0 }, lend: true });
  const asked = [];
  let n1 = 0;
  d.shrinker('n1', (bytes, why) => { asked.push(['n1', bytes / MB, why]); const f = Math.min(bytes, n1); n1 -= f; d.give('n1', f); return f; });
  d.shrinker('resident', (bytes, why) => { asked.push(['resident', bytes / MB, why]); return 0; });
  assert.ok(d.take('n1', 200 * MB)); n1 = 200 * MB;
  assert.ok(d.take('resident', 60 * MB));
  assert.ok(d.take('resident', 40 * MB), 'its own share: the borrower gives it back, with no `evict` asked');
  assert.deepEqual(asked, [['n1', 20, "resident's own share"]]);
  assert.deepEqual([d.usedBy('n1') / MB, d.usedBy('resident') / MB, d.stats.taken / MB], [180, 100, 280]);
  // and Starfish's room is made from what was borrowed first
  asked.length = 0;
  const e = createBudget({ limit: 300 * MB, caps: { resident: 100 * MB, n1: 50 * MB, n2: 50 * MB, picture: 25 * MB, scratch: 25 * MB, starfish: 50 * MB }, lend: true });
  let held = 0;
  e.shrinker('resident', (bytes) => { asked.push(['resident', bytes / MB]); return 0; });
  e.shrinker('n1', (bytes) => { asked.push(['n1', bytes / MB]); const f = Math.min(bytes, held); held -= f; e.give('n1', f); return f; });
  assert.ok(e.take('resident', 100 * MB)); assert.ok(e.take('n1', 100 * MB)); held = 100 * MB; assert.ok(e.take('scratch', 25 * MB)); assert.ok(e.take('picture', 25 * MB));
  assert.equal(e.take('n1', 4 * MB), false, 'the shares\' sum (250 MB) is held');
  return e.reserve(60 * MB, 'Starfish').then((free) => {
    assert.deepEqual(asked[0], ['n1', 10], 'the borrower first, for what it holds past its share');
    assert.equal(e.stats.total, 300 * MB); free();
    e.lending(false); assert.equal(e.take('n1', 1), false, 'switched off (the phone test): the caps hard again');
  });
});
